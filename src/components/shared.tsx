import { useEffect, useRef, type ReactNode } from 'react';
import { Check, LoaderCircle, X } from 'lucide-react';
import type { Evaluation, Run } from '@/core/types';

export const ACTIVE = ['queued', 'baseline', 'repairing', 'evaluating'];
export const REPOSITORY = 'gather/booking-fixture';

export const LABELS: Record<string, string> = {
  checked: 'Checked', regression: 'Checks failed', clean: 'Checks passed',
  awaiting_approval: 'Needs approval', queued: 'Queued', baseline: 'Reproducing', repairing: 'Repairing', evaluating: 'Evaluating',
  ready: 'Review ready', failed: 'Failed', cancelled: 'Cancelled', published: 'Published', not_reproduced: 'Not reproduced',
  interrupted: 'Interrupted', timeout: 'Timed out', infrastructure: 'Environment error', inconclusive: 'Inconclusive',
  neither_passed: 'Neither passed', passed: 'Passed', pending: 'Waiting', error: 'Error',
};

/** The specific reason wins over the general status, so "not reproduced" never reads as a plain failure. */
export const runStatus = (run: Run) => run.status==='checked'&&run.baseline?(run.baseline.passed?'clean':'regression'):run.reason||run.status;
export const short = (value?: string) => (value ? value.slice(0, 9) : 'Pending');
export const artifact = (id: string, path: string) => `/api/artifacts/${id}/${path}`;
export const passedCount = (evaluation: Evaluation) => evaluation.checks.filter(c => c.passed).length;
export const seconds = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
export const clock = (at: string, withSeconds = false) =>
  new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: withSeconds ? '2-digit' : undefined });

/** The recorded names are written for engineers. The page says what happens. */
const CHECK_NAMES: Record<string, string> = {
  reservation: 'One person books the last seat',
  race: 'Two people book at the same moment',
  idempotency: 'The same request arrives twice',
  identity: 'Someone else reuses a request key',
  ownership: 'Bob tries to cancel Alice’s booking',
  cancellation: 'A cancelled seat opens up once',
  'cancel-replay': 'A cancelled request arrives again',
  consistency: 'The seat count survives a refresh',
  'ui-persistence': 'A browser booking survives a refresh',
  'ui-race': 'Two people book through their browsers',
};
export const checkName = (check: { id: string; name: string }) => CHECK_NAMES[check.id] || check.name;

const TONES: Record<string, string> = {
  regression:'red',clean:'green',
  passed: 'green', published: 'green',
  failed: 'red', error: 'red', timeout: 'red', infrastructure: 'red', neither_passed: 'red',
  awaiting_approval: 'amber', ready: 'amber',
};

export function Status({ status }: { status: string }) {
  const working = ACTIVE.includes(status);
  return (
    <span className={`tag ${TONES[status] || 'neutral'}`}>
      {working && <LoaderCircle size={13} className="spin" aria-hidden />}
      {LABELS[status] || status}
    </span>
  );
}

/** A verdict is always a word and a shape, never color alone. */
export function Verdict({ passed, inconclusive }: { passed: boolean; inconclusive?: boolean }) {
  if (inconclusive) return <span className="verdict"><span className="verdict-word">Unclear</span></span>;
  return (
    <span className={`verdict ${passed ? 'pass' : 'fail'}`}>
      {passed ? <Check size={15} strokeWidth={2.6} aria-hidden /> : <X size={15} strokeWidth={2.6} aria-hidden />}
      <span className="verdict-word">{passed ? 'Pass' : 'Fail'}</span>
    </span>
  );
}

/** Native dialog: the browser traps focus, closes on Escape and returns focus. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="dialog-title"
      onCancel={e => { e.preventDefault(); onClose(); }}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="dialog-body">
        <header className="dialog-head">
          <h2 id="dialog-title">{title}</h2>
          <button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={20} /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
