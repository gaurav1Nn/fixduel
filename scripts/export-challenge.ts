import {DatabaseSync} from 'node:sqlite';
import {readFile, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import type {Run} from '../src/core/types';
import type {Acceptance} from '../src/repository/acceptance';
import {isRecordablePricingRun} from '../src/repository/rehearsal';

// Questions and possible answers are curated. Only measured values belong in results.
const questions = [
  {id:'quantity-two', input:'2 items at $10 each', expected:'20', choices:['20','30','21']},
  {id:'receipt-total', input:'Receipt for a $20 charge', expected:'USD 20', choices:['USD 21','USD 20','USD 30']},
  {id:'free-item', input:'2 free items', expected:'0', choices:['1','2','0']},
  {id:'quantity-zero', input:'0 items at $10 each', expected:'0', choices:['0','1','10']},
  {id:'quantity-one', input:'1 item at $10', expected:'10', choices:['20','10','11']},
  {id:'rounding', input:'2 units at $1.255 each', expected:'2.51', choices:['2.51','3.7649999999999997','2.52']},
  {id:'receipt-cents', input:'Receipt for a $2.51 charge', expected:'USD 2.51', choices:['USD 2.51','USD 3.51','USD 2.50']},
  {id:'receipt-zero', input:'Receipt for a $0 charge', expected:'USD 0', choices:['USD 1','USD 0','USD 10']},
];

function observation(question:typeof questions[number], evidence:Acceptance) {
  const check = evidence.checks.find(c => c.id === question.id);
  const observed = question.choices.find(value => check?.detail === `Expected ${question.expected}, observed ${value}`);
  if (!observed || check?.passed !== (observed === question.expected)) {
    throw new Error('The measurement is inconsistent or outside the reviewed pricing examples.');
  }
  return observed;
}

export async function challengeEvidence(run:Run) {
  const report = run.repositoryReport;
  if (report?.status !== 'verified' || report.baseline?.passed !== false ||
      !report.baseline.checks.some(c => !c.passed) || !await isRecordablePricingRun(run)) {
    throw new Error('A verified Codex pricing run with a reproduced failure is required.');
  }
  const cases = questions.map(question => {
    const original = observation(question, report.baseline!);
    if (original !== observation(question, run.baseline!)) throw new Error('Original measurements disagree.');
    const fixes = (['a','b'] as const).map(id => {
      const candidate = run.candidates.find(c => c.id === id);
      const attempt = report.candidates.find(c => c.id === id)?.attempts.at(-1);
      if (!candidate?.evaluation || !attempt?.verification || !attempt.acceptance?.passed ||
          attempt.acceptance.suiteHash !== report.suiteHash || attempt.acceptance.checks.length !== questions.length) {
        throw new Error('The first check and the fresh-copy check must both be present.');
      }
      const result = observation(question, attempt.verification);
      if (result !== observation(question, attempt.acceptance) || result !== observation(question, candidate.evaluation)) {
        throw new Error('Candidate measurements disagree.');
      }
      return result;
    });
    return {...question, values:[original, ...fixes]};
  });
  return {identicalPatches:run.candidates[0].patchHash === run.candidates[1].patchHash, cases};
}

// Explicit offline export from the run already selected for the public walkthrough.
// Never serve private run data or read the database in the browser or during a build.
async function main() {
  const {runId,sourceCommit} = JSON.parse(await readFile('demo/local-repository-walkthrough.json','utf8'));
  const db = new DatabaseSync(join(process.env.PROOF_DATA_DIR || '.proof','proof.sqlite'),{readOnly:true});
  try {
    const row = db.prepare('SELECT data FROM runs WHERE id=?').get(runId);
    if (typeof row?.data !== 'string') throw new Error('The recorded pricing run is missing.');
    const run:Run = JSON.parse(row.data);
    if (!/^[a-f0-9]{40}$/.test(sourceCommit) || run.repository?.revision !== sourceCommit) {
      throw new Error('The recording and saved pricing run use different sources.');
    }
    const evidence = await challengeEvidence(run);
    const replay = {commit:sourceCommit.slice(0,10), ...evidence};
    await writeFile('src/components/demo/pricing-replay.json', JSON.stringify(replay,null,2)+'\n');
  } finally { db.close(); }
}
if (import.meta.url === pathToFileURL(resolve(process.argv[1] || '')).href) {
  main().catch(error => {console.error(error.message);process.exitCode=1;});
}
