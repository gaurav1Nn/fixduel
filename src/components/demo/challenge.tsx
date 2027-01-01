'use client';

import {useId, useRef, useState} from 'react';
import {ArrowRight, Check, ChevronDown, ReceiptText, X} from 'lucide-react';
import replay from './pricing-replay.json';
import styles from './challenge.module.css';

const amount = (value:string) => value.startsWith('USD ') ? value : '$' + value;
const versions = ['Original', 'Fix A', 'Fix B'];

export function Challenge() {
  const panel = useId();
  const select = useRef<HTMLSelectElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [index, setIndex] = useState(0);
  const [pick, setPick] = useState<string>();
  const row = replay.cases[index];
  const original = row.values[0];
  const receipt = row.id.startsWith('receipt-');

  function choose(next:number) {
    setIndex(next);
    setPick(undefined);
  }

  return (
    <section className={styles.challenge} aria-label="Pricing challenge">
      <button type="button" className={styles.toggle} aria-expanded={expanded} aria-controls={panel}
        aria-label="Try the pricing challenge" onClick={() => setExpanded(!expanded)}>
        <ReceiptText size={23} aria-hidden />
        <span className={styles.title}>Try the pricing challenge</span>
        <span className={styles.label}>Saved Codex run · {replay.cases.length} checks</span>
        <ChevronDown className={styles.arrow} size={20} aria-hidden />
      </button>
      <div id={panel} hidden={!expanded}>
        {expanded && <div className={styles.body}>
          <div className={styles.scenario}>
            <label>
              <span>Pricing scenario <code>{index+1} / {replay.cases.length}</code></span>
              <select ref={select} aria-label="Pricing scenario" value={row.id} onChange={e => choose(e.target.selectedIndex)}>
                {replay.cases.map(item => <option key={item.id} value={item.id}>{item.input}</option>)}
              </select>
            </label>
            <p>Replay of commit <code>{replay.commit}</code>. You can explore these recorded examples without running code or calling a model.</p>
          </div>
          <div className={styles.round}>
            <h3>{receipt ? 'What did the original receipt show?' : 'What total did the original code return?'}</h3>
            <div className={styles.choices}>
              {row.choices.map(value => (
                <button type="button" key={value} aria-pressed={pick === value}
                  onClick={() => setPick(value)}>{amount(value)}</button>
              ))}
            </div>
            <div role="status" aria-atomic="true">
              {pick && <>
                <p className={styles.feedback}>
                  {pick === original ? <strong>Correct. </strong> : null}
                  You picked {amount(pick)}. {original === row.expected
                    ? <>The original passed here.{row.id === 'free-item' && ' Even an extra item costs nothing when the price is zero.'}</>
                    : <>The original returned {amount(original)} instead of {amount(row.expected)}.</>}
                </p>
                <ul aria-label="Observed outputs" className={styles.receipts}>
                  {row.values.map((value, i) => {
                    const passed = value === row.expected;
                    const Icon = passed ? Check : X;
                    return <li key={versions[i]}>
                      <span>{versions[i]}</span>
                      <strong>{amount(value)}</strong>
                      <span className={passed ? 'pass' : 'fail'}><Icon size={15} aria-hidden />{passed ? 'Passed' : 'Failed'}</span>
                    </li>;
                  })}
                </ul>
                <p className={styles.verification}>
                  {replay.identicalPatches && 'Both strategies produced identical patches. '}
                  Each fix passed all {replay.cases.length} checks again in a fresh copy.
                </p>
              </>}
            </div>
            {pick && <button type="button" className="link" onClick={() => {
              choose((index+1) % replay.cases.length);
              select.current?.focus();
            }}>Next scenario <ArrowRight size={16} aria-hidden /></button>}
          </div>
        </div>}
      </div>
    </section>
  );
}
