import {
  openSync,
  closeSync,
  mkdirSync,
  writeFileSync,
  renameSync,
  unlinkSync,
  constants,
} from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { RunLogEntrySchema, type RunLogEntry } from '../types/contracts.js';
import type { WorkflowExecutionResult } from '../omega/workflow.js';
import { redactSecrets } from '../adapters/sonar-client.js';

export const credential =
  /(?:ghp_|squ_|sk-|github_pat_)[\w.-]+|Bearer[ \t]+(?!\[redacted\])[^\s"',}]+/i;
export function clean(value: string) {
  const keys = ['OMEGA_API_KEY', 'SONAR_TOKEN', 'TIRION_VORTEX_TOKEN', 'GITHUB_TOKEN'].map(
    (k) => process.env[k] ?? '',
  );
  return redactSecrets(value, keys).replaceAll(new RegExp(credential.source, 'gi'), '[redacted]');
}
export function escapeHtml(value: string) {
  return clean(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
export function atomic(path: string, body: string) {
  const temp = path + '.' + randomUUID() + '.tmp';
  const fd = openSync(temp, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, body);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, path);
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch {
      // Preserve the write failure even if the disk also refuses cleanup.
    }
    throw error;
  }
}
export function ist(ms: number) {
  return new Date(ms + 19800000).toISOString().replace('Z', '+05:30');
}
export function humanLogLine(e: RunLogEntry) {
  const line = `[${ist(Date.parse(e.utcTs)).slice(0, 19).replace('T', ' ')} IST | ${e.utcTs}] [seq=${e.seq}] [run=${e.runId}] [${e.phase}] [${e.agentId}] ${e.result} (${Math.round(e.durationMs)}ms) — ${e.action}`;
  return line.replaceAll(/\p{Cc}/gu, ' ') + '\n';
}

// A consistency check for accidental mixing/truncation, not proof of authenticity.
export function timelineDigest(rows: RunLogEntry[]) {
  const hash = createHash('sha256');
  for (const row of rows) hash.update(JSON.stringify(RunLogEntrySchema.parse(row))).update('\n');
  return hash.digest('hex');
}
export function reportFooter(digest: string, body: string) {
  const checksum = createHash('sha256').update(digest).update(body).digest('hex');
  return '\n<!-- timeline ' + digest + ' report ' + checksum + ' -->\n';
}
export function appendRunLog(outputDir: string, entry: RunLogEntry, logBaseName = 'night-shift') {
  if (!/^[\w-]+$/.test(logBaseName)) throw Error('Invalid log name');
  const e = RunLogEntrySchema.parse(
    JSON.parse(
      JSON.stringify(RunLogEntrySchema.parse(entry), (_, v: unknown) =>
        typeof v === 'string' ? clean(v) : v,
      ),
    ),
  );
  mkdirSync(outputDir, { recursive: true });
  const base = join(outputDir, logBaseName);
  function append(path: string, data: string) {
    const fd = openSync(
      path,
      constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      writeFileSync(fd, data);
    } finally {
      closeSync(fd);
    }
  }
  append(base + '.jsonl', JSON.stringify(e) + '\n');
  append(base + '.log', humanLogLine(e));
  return e;
}
import type { Job } from '../patrol/incident.js';

export type Finding = Pick<
  WorkflowExecutionResult,
  | 'triage'
  | 'revisedTriage'
  | 'diagnosis'
  | 'repairResult'
  | 'verificationVerdict'
  | 'verifierReview'
  | 'patchContent'
> & {
  probes?: Job['evidence'];
  decisionSource?: string;
  investigator?: WorkflowExecutionResult['investigator'];
  probeCounts: Record<string, number>;
  testId: string;
};
export interface Summary {
  runId: string;
  startedAtUtc: string;
  finishedAtUtc: string;
  elapsedMs: number;
  humanIntervention: boolean;
  sonarGateStatus: string;
  sonarProjectUrl: string;
  crashRecoveries: number;
  sweepsExecuted: number;
  incidents: Finding[];
  timeline: RunLogEntry[];
}
const h = escapeHtml;
function approved(i: Finding) {
  const ok = 'APPROVED_FOR_HUMAN_REVIEW';
  return (
    i.verificationVerdict.status === ok &&
    i.verifierReview.recommendedStatus === ok &&
    i.repairResult.status === 'PATCH_PRODUCED' &&
    i.repairResult.vortexPassed !== false &&
    !!i.patchContent
  );
}
function metrics(s: Summary) {
  const seconds = Math.floor(s.elapsedMs / 1000);
  const approvedCount = s.incidents.filter(approved).length;
  return {
    Elapsed: `${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m ${seconds % 60}s`,
    Sweeps: s.sweepsExecuted,
    Incidents: s.incidents.length,
    'Kernel alternatives ruled out': s.incidents.reduce(
      (sum, i) => sum + i.diagnosis.falsifiedHypotheses.length,
      0,
    ),
    'Verified patches': approvedCount,
    'Rejected / abstained': s.incidents.length - approvedCount,
    'Sonar gate': s.sonarGateStatus,
    Recoveries: s.crashRecoveries,
    'Human intervention': s.humanIntervention,
  };
}
const labels = {
  ISO: 'Run alone',
  ORD: 'Original or reduced order',
  DDMIN: 'Test a subset',
  REV: 'Victim first',
  CTRL: 'Unrelated predecessor',
};
const matrix = Object.keys(labels);
function evidence(i: Finding) {
  const d = i.diagnosis;
  const probes = i.probes ?? [];
  const refs = (onlyIsolation: boolean) =>
    probes.flatMap((p, n) => (!onlyIsolation || p.probeType === 'ISO' ? ['P' + (n + 1)] : []));
  const proposed = i.triage.hypotheses
    .map((x, n) => {
      const ids = x.kind === 'SONAR_DEBT' ? [] : refs(x.kind !== 'ORDER_DEPENDENCY');
      return `<li><b>A${n + 1} · ${h(x.kind)}</b> ${h(x.claim)}
      <br><small>${ids.length ? 'Related observations · ' + ids.join(', ') : 'No linked observations'}</small></li>`;
    })
    .join('');
  const rows = probes
    .map(
      (p, n) =>
        `<tr><td>P${n + 1}</td><td>${h(labels[p.probeType as keyof typeof labels] ?? p.probeType)}</td>
     <td>${p.sequence.map(h).join(' → ')}</td>
     <td>${h(p.victimStatus)} · ${Math.round(p.durationMs)} ms
     <details><summary>Trace</summary>${h(p.utc)}<br>Output hash · ${h(p.stdoutHash)}
     <br>Failure fingerprint · ${h(p.failureFingerprint ?? 'none')}</details></td></tr>`,
    )
    .join('');
  const rejected = d.falsifiedHypotheses.map((x) => '<del>' + h(x.claim) + '</del>').join(' · ');
  return `<article><small>${h(i.decisionSource ?? 'Provider unspecified')} · ${h(i.triage.priority)}</small>
    <h3>${h(i.testId)} · ${h(d.verdict)}</h3>
    <strong>${h(d.polluterFiles.join(' → '))}</strong><p>${h(d.evidenceSummary)}</p>
    <p><b>Kernel alternatives ruled out in these trials</b><br>${rejected || 'None'}</p>
    <details><summary>Agent suggestions · individual claims remain unverified</summary>
    <p>Priority candidates · ${h(i.triage.selectedPredecessors.join(' → '))}</p>
    <p>${h(i.triage.rationale)}</p><ol>${proposed}</ol>
    ${i.revisedTriage ? '<p>Revised candidates after passing subset · ' + h(i.revisedTriage.selectedPredecessors.join(' → ')) + '</p>' : ''}
    ${i.investigator ? '<p>Investigator · ' + h(i.investigator.rootCauseExplanation) + '</p>' : ''}
    <p>Verifier · ${h(i.verifierReview.recommendedStatus)} · ${h(i.verifierReview.nextHumanAction)}</p></details>
    <table><caption>Diagnostic probe counts</caption><tr>${matrix.map((k) => '<th>' + k + '</th>').join('')}</tr>
    <tr>${matrix.map((k) => '<td>' + String(i.probeCounts[k] ?? 0) + '</td>').join('')}</tr></table>
    <small>ISO alone · ORD ordered · DDMIN subset · REV victim first · CTRL unrelated test</small>
    <details><summary>Inspect ${probes.length} recorded probes</summary>
    ${rows ? '<table><thead><tr><th>ID</th><th>Experiment</th><th>Execution order</th><th>Outcome</th></tr></thead><tbody>' + rows + '</tbody></table>' : 'No individual records available.'}</details></article>`;
}
function review(i: Finding) {
  const r = i.repairResult;
  const command = r.branchOrPatchPath
    ? "git apply -- '" + r.branchOrPatchPath.replaceAll("'", "'\\''") + "'"
    : 'Inspect the inline diff';
  return `<article><h3>${h(i.testId)}</h3><b>Base Sonar · ${h(i.verificationVerdict.sonarGateStatus)} / Vortex · ${h(String(r.vortexPassed ?? 'unreported'))}</b><p>${h(i.verificationVerdict.reasons.join(' '))}</p><details><summary>Review unified diff</summary><pre>${h(i.patchContent ?? '')}</pre></details><code>${h(command)}</code></article>`;
}
function refusal(i: Finding) {
  const v = i.verificationVerdict,
    r = i.verifierReview;
  return `${i.testId} · ${i.diagnosis.verdict} · ${i.repairResult.status} · checks ${v.status} · review ${r.recommendedStatus} · ${[...new Set([...v.reasons, ...r.additionalConcerns, r.nextHumanAction])].join(' ')}`;
}
function timeline(rows: RunLogEntry[]) {
  const buttons = ['All', 'Triage', 'Investigate', 'Repair', 'Verify', 'Patrol']
    .map((k) => `<button data-filter="${h(k.toLowerCase())}">${h(k)}</button>`)
    .join('');
  return (
    (rows.length > 500
      ? '<p>Latest 500 of ' +
        rows.length +
        ' events. See night-shift.jsonl for the full history.</p>'
      : '') +
    buttons +
    '<table><thead><tr><th>IST</th><th>Phase</th><th>Observation</th><th>ms</th></tr></thead><tbody>' +
    rows
      .slice(-500)
      .map(
        (e) =>
          `<tr data-phase="${h(e.phase)}"><td>${h(e.istTs.slice(11, 19))}</td><td>${h(e.phase)}</td><td>${h(e.action)} · ${h(e.result)}</td><td>${h(String(Math.round(e.durationMs)))}</td></tr>`,
      )
      .join('') +
    '</tbody></table>'
  );
}
const style = `*{box-sizing:border-box}body{background:#101920;color:#ecf3f5;font:16px/1.55 system-ui;max-width:1050px;margin:auto;padding:4vw;overflow-wrap:anywhere}header,article{background:#192831;border-radius:16px;padding:20px;margin:12px 0}header{border-top:4px solid #69dfc1}h1,h2,b,caption{color:#80e2cf}h2{margin-top:2em}del{color:#f3b598}.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:16px}strong{display:block;font-size:1.2em}table{width:100%;text-align:left;border-collapse:collapse}td,th{border-bottom:1px solid #38505d;padding:7px}button{background:#b4efe5;border:0;border-radius:6px;padding:9px;margin:3px;cursor:pointer}pre{white-space:pre-wrap}.hidden{display:none}summary{cursor:pointer;color:#9cead9;padding:10px 0}details[open]{border-left:2px solid #508979;padding-left:12px}summary:focus-visible{outline:2px solid #f3b598}button:hover,button:focus-visible{background:white}button[aria-pressed=true]{background:#f3b598}h1{font-size:clamp(1.45rem,4vw,2.3rem);line-height:1.2;margin:.3em 0}h2{font-weight:600;font-size:1.35rem}h3{font:600 1rem ui-monospace,monospace}header p{font:13px/1.65 ui-monospace,monospace;color:#aac4cc}.stats>div{background:#101920;padding:12px;border-radius:8px;font-size:.85rem;color:#b7ccd2}.stats strong{font-variant-numeric:tabular-nums;color:white}caption{text-align:left;font-size:.85rem}small{font-size:.85rem;color:#b7ccd2}td{font-size:.88rem;font-variant-numeric:tabular-nums}article table{table-layout:fixed}tr[data-phase] td:first-child{white-space:nowrap}@media(max-width:540px){body{padding:12px}header,article{padding:12px}.stats{grid-template-columns:1fr 1fr;gap:6px}td,th{font-size:.75rem;padding:4px}}`;
const script = `for(const b of document.querySelectorAll('button'))b.onclick=()=>{for(const button of document.querySelectorAll('button'))button.setAttribute('aria-pressed',String(button===b));for(const row of document.querySelectorAll('[data-phase]'))row.classList.toggle('hidden',b.dataset.filter!=='all'&&b.dataset.filter!==row.dataset.phase)}`;
function markdown(i: Finding) {
  return [
    '## ' + i.testId + ' · ' + i.diagnosis.verdict,
    i.diagnosis.evidenceSummary,
    i.diagnosis.polluterFiles.join(', '),
    'Agent suggestions (unverified) · ' + i.triage.hypotheses.map((x) => x.claim).join(', '),
    'Kernel alternatives ruled out · ' +
      i.diagnosis.falsifiedHypotheses.map((x) => x.claim).join(', '),
    matrix.map((k) => k + ' ' + (i.probeCounts[k] ?? 0)).join(' / '),
    approved(i)
      ? 'Review · ' + (i.repairResult.branchOrPatchPath ?? 'inline diff in HTML')
      : refusal(i),
  ]
    .map(h)
    .join('\n\n');
}
export function generateMorningReport(s: Summary, outputDir = 'runs') {
  mkdirSync(outputDir, { recursive: true });
  const stats = Object.entries(metrics(s));
  const title = 'FalsifyShift · ' + h(s.runId);
  const period = h([s.startedAtUtc, s.finishedAtUtc, s.sonarProjectUrl].join(' · '));
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${style}</style><body><header><small>MORNING REPORT &nbsp; / &nbsp; TEST ORDER INVESTIGATION</small><h1>${title}</h1><p>${period}</p><div class="stats">${stats.map(([k, v]) => `<div>${h(k)}<strong>${h(String(v))}</strong></div>`).join('')}</div></header>
 <h2>What I Saved You From Blaming</h2>${s.incidents.map(evidence).join('') || 'No diagnosed incidents.'}
 <h2>Ready for Your Morning Coffee Review</h2>${s.incidents.filter(approved).map(review).join('') || 'No verified patches.'}
 <h2>What I Refused to Guess or Merge</h2>${
   s.incidents
     .filter((i) => !approved(i))
     .map((i) => '<article>' + h(refusal(i)) + '</article>')
     .join('') || 'No withheld candidates.'
 }
 <h2>Overnight Timeline</h2><p><a style="color:#9cead9" href="morning-report.md" download>Download report (Markdown)</a></p>${timeline(s.timeline)}<script>${script}</script></body></html>`;
  const md = [
    '# ' + title,
    period,
    ...stats.map(([k, v]) => '- ' + h(k) + ' · ' + h(String(v))),
    ...s.incidents.map(markdown),
  ].join('\n\n');
  // Avoid hashing the full history on every intermediate cycle.
  const final = s.timeline.at(-1);
  const digest =
    final?.phase === 'patrol' && final.action === 'finish'
      ? timelineDigest(s.timeline)
      : 'in-progress';
  atomic(join(outputDir, 'morning-report.md'), md + reportFooter(digest, md));
  atomic(join(outputDir, 'morning-report.html'), html + reportFooter(digest, html));
}
