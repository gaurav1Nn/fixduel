import { useEffect, useRef, useState } from 'react';
import type { IssueDraft } from '@/core/issue-intake';
import styles from './issue-intake.module.css';

interface Props {
  profileId: string;
  disabled?: boolean;
  onImport: (title: string, report: string) => void;
}

export function IssueIntake({ profileId, disabled, onImport }: Props) {
  const [value, setValue] = useState('');
  const [draft, setDraft] = useState<IssueDraft>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [imported, setImported] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const valid = /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));

  useEffect(() => () => pending.current?.abort(), [profileId]);

  function clearPreview() {
    pending.current?.abort();
    setLoading(false);
    setDraft(undefined);
    setError('');
    setImported(false);
  }

  async function preview() {
    if (!valid || loading || disabled) return;
    clearPreview();
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    try {
      const response = await fetch('/api/github/issue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ number: Number(value), profileId: profileId || undefined }),
        signal: controller.signal,
      });
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (response.ok) setDraft(data);
      else setError(data.error || 'Unable to read the issue.');
    } catch {
      if (!controller.signal.aborted) setError('Could not reach the server. Try again.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return (
    <details className={styles.intake} onToggle={event => {
      if (!event.currentTarget.open) clearPreview();
    }}>
      <summary>Import a GitHub issue</summary>
      <p>Use an open issue from the linked repository. This only reads from GitHub.</p>
      <div className={styles.lookup}>
        <input
          aria-label="GitHub issue number" placeholder="Issue number" inputMode="numeric"
          autoComplete="off" maxLength={16} value={value} disabled={disabled}
          onChange={event => { clearPreview(); setValue(event.target.value); }}
          onKeyDown={event => {
            // A lookup inside the New duel form must never submit the surrounding form.
            if (event.key === 'Enter') { event.preventDefault(); void preview(); }
          }}
        />
        <button type="button" className="button" disabled={disabled || !valid || loading} onClick={() => void preview()}>
          {loading ? 'Reading…' : 'Preview issue'}
        </button>
      </div>
      {error && <p role="alert" className="problem">{error}</p>}
      {draft && (
        <div className={styles.preview}>
          <a href={draft.url} target="_blank" rel="noreferrer">{draft.repo}#{draft.number}</a>
          {imported ? (
            <p role="status">Draft copied. Review the title and report below before continuing.</p>
          ) : (
            <>
              <p className={styles.report}>{draft.report}</p>
              {draft.truncated && <p>Long issue shortened. Check the original for missing steps.</p>}
              <strong>Reproduction plan</strong>
              {draft.suggestedRule && <p>Suggested rule to review · {draft.suggestedRule}</p>}
              <p>Confirm the inputs and expected result below. After approval, run the checks on {draft.revision ? <code>{draft.revision.slice(0, 9)}</code> : 'the original booking app'} and compare both fixes against the same rules.</p>
              <p>This replaces your draft. Remove private details before sending it to a model or sharing a run.</p>
              <button type="button" className="button" disabled={disabled} onClick={() => {
                onImport(draft.title, draft.report);
                setImported(true);
              }}>Use this issue</button>
            </>
          )}
        </div>
      )}
    </details>
  );
}
