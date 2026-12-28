import {Fragment} from 'react';
import type {Run} from '../core/types';
import type {RepositoryReview} from '../repository/review';
import {diagnosisData} from './diagnosis-data';
import styles from './diagnosis.module.css';

export function Diagnosis({run, review}: {run: Run; review: RepositoryReview}) {
  const data = diagnosisData(run, review);
  if (!data) return null;
  const [primary, ...others] = data.failures;

  function observation(failure: typeof primary) {
    return <div className={styles.observation}>
      <strong>{failure.name}</strong>
      <dl>
        <dt className="fail">Original · Failed</dt><dd>{failure.original}</dd>
        {failure.results.map(result => <Fragment key={result.id}>
          <dt className="pass">Fix {result.id.toUpperCase()} · Passed</dt>
          <dd>{result.detail}</dd>
        </Fragment>)}
      </dl>
    </div>;
  }

  return <section aria-label="Root cause analysis" className={styles.analysis}>
    <h3>Root cause analysis</h3>
    {data.report && <p className={styles.report}>Bug report · {data.report}</p>}
    {observation(primary)}
    {others.length > 0 && <details>
      <summary>{others.length} other {others.length === 1 ? 'failure' : 'failures'} on the original</summary>
      {others.map((failure, index) => <div key={index}>{observation(failure)}</div>)}
    </details>}
    {data.patches.map(({agents, hunks}) => <details key={agents[0].id}>
      <summary>Inspect changed lines · {agents.map(agent => 'Fix ' + agent.id.toUpperCase()).join(' and ')}</summary>
      {agents.map(agent => <p key={agent.id}><strong>Fix {agent.id.toUpperCase()} agent assessment</strong> · {agent.cause}</p>)}
      <p className={styles.note}>Independent checks passed on a fresh copy of the full patch. The role of each changed line remains a hypothesis.</p>
      {hunks.map((hunk, index) => <figure key={index}>
        <figcaption><code>{hunk.path}</code></figcaption>
        {hunk.lines.map(({side, number, text}) => <div key={side + number} className={styles[side]}>
          <span aria-label={(side === 'removed' ? 'Original' : 'Patched') + ' line ' + number}>
            {side === 'removed' ? '−' : '+'}{number}
          </span>
          <code>{text}</code>
        </div>)}
      </figure>)}
      <p className={styles.note}>{!hunks.length && 'No numbered excerpts are available. '}See Changes for the complete diff.</p>
    </details>)}
  </section>;
}
