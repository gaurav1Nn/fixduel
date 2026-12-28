'use client';
import { Stage } from './kit/stage';
import type { Act } from './kit/act';
import { Window } from './kit/window';
import { Button } from './kit/controls/Button';
import { Roll } from './kit/motion/Roll';
import './repair-demo.css';

// A crash test. The same booking app runs three times: the original and two
// fixes. In each one Alice and Bob reach for the last seat at the same moment.
// The original sells it twice, fix A holds, fix B only looks safe because it
// checks before it writes. This is an illustration. It never reads run data.

type Phase = 'idle' | 'aim' | 'press' | 'done';
type State = { original: Phase; fixes: Phase; lines: number; ready: boolean; approved: boolean };
const START: State = { original: 'idle', fixes: 'idle', lines: 0, ready: false, approved: false };
const END: State = { original: 'done', fixes: 'done', lines: 2, ready: true, approved: false };

type Line = { text: string; kind?: 'cut' | 'new' };
type Version = { id: 'original' | 'a' | 'b'; name: string; holds: boolean; verdict: string; code?: Line[] };
const VERSIONS: Version[] = [
  { id: 'original', name: 'Original', holds: false, verdict: 'Sold the seat twice' },
  { id: 'a', name: 'Fix A', holds: true, verdict: 'Sold it once', code: [
    { text: 'async reserve(user) {' },
    { text: '  const left = await seats()', kind: 'cut' },
    { text: '  if (left > 0) await book(user)', kind: 'cut' },
    { text: '  INSERT INTO bookings …', kind: 'new' },
    { text: '  WHERE NOT EXISTS (active)', kind: 'new' },
    { text: '}' },
  ] },
  { id: 'b', name: 'Fix B', holds: false, verdict: 'Still sold it twice', code: [
    { text: 'async reserve(user) {' },
    { text: '  const left = await seats()' },
    { text: '  if (left < 1) return soldOut()', kind: 'new' },
    { text: '  await sleep(5)', kind: 'new' },
    { text: '  if (left > 0) await book(user)' },
    { text: '}' },
  ] },
];

async function script(a: Act<State>) {
  await a.wait(900);
  a.mark('original');
  a.put({ original: 'aim' });
  await a.wait(950);
  a.put({ original: 'press' });
  await a.wait(170);
  a.put({ original: 'done' });
  await a.wait(1500);
  a.mark('write');
  a.put({ lines: 1 });
  await a.wait(550);
  a.put({ lines: 2 });
  await a.wait(1300);
  a.mark('fixes');
  a.put({ ready: true });
  await a.wait(700);
  a.put({ fixes: 'aim' });
  await a.wait(950);
  a.put({ fixes: 'press' });
  await a.wait(170);
  a.put({ fixes: 'done' });
  await a.wait(1300);
  a.mark('approve');
  await a.move({ at: 'approve', x: 0.93, y: 0.86 });
  await a.wait(200);
  await a.click();
  a.put({ approved: true });
  await a.wait(400);
  await a.move('rest');
  await a.wait(2200);
  // The next pair of fixes is written over the last, then the seats reopen.
  a.mark('reset');
  a.put({ ready: false, approved: false });
  await a.wait(500);
  a.put({ fixes: 'idle', original: 'idle', lines: 0 });
  await a.wait(500);
}

function Person({ name, phase, booked, late }: { name: string; phase: Phase; booked: boolean; late?: boolean }) {
  const done = phase === 'done';
  return (
    <div className="rd-person">
      <span className="rd-name">{name}</span>
      <span className="rd-reserve" data-result={done ? (booked ? 'booked' : 'out') : undefined}>
        <Button variant="secondary" data-pressed={phase === 'press' || undefined}>{done ? (booked ? 'Booked' : 'Sold out') : 'Reserve'}</Button>
        <svg className="rd-pointer" data-at={phase} data-late={late || undefined} width="16" height="18" viewBox="0 0 16 18" aria-hidden>
          <path d="M1.5 1.5v13.2l3.6-3.3 2.4 5.4 2.4-1-2.4-5.3h5.1Z" fill="#111111" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      </span>
    </div>
  );
}

function Booking({ version: v, phase, approved }: { version: Version; phase: Phase; approved: boolean }) {
  const done = phase === 'done';
  const seats = !done ? '1' : v.holds ? '0' : '−1';
  return (
    <div className="rd-app">
      <div className="rd-count" data-bad={(done && !v.holds) || undefined}>
        <span className="rd-figure"><Roll>{seats}</Roll></span>
        <span className="rd-unit">{seats === '1' ? 'seat' : 'seats'} left<br />Saturday workshop</span>
      </div>
      <Person name="Alice" phase={phase} booked />
      <Person name="Bob" phase={phase} booked={!v.holds} late />
      <div className="rd-verdict" data-show={done || undefined} data-pass={v.holds || undefined}>
        <span>{v.verdict}</span>
        {v.id === 'a' && <Button variant="primary" data-target="approve" className="rd-approve">{approved ? 'Pull request open' : 'Approve fix A'}</Button>}
      </div>
    </div>
  );
}

function Code({ lines, shown, away }: { lines: Line[]; shown: number; away: boolean }) {
  const fresh = lines.filter(l => l.kind === 'new');
  return (
    <div className="rd-code" data-away={away || undefined}>
      <div className="rd-file">booking.mjs</div>
      {lines.map(line => {
        const on = line.kind === 'new' ? fresh.indexOf(line) < shown : line.kind === 'cut' && shown > 0;
        return <div key={line.text} className="rd-line" data-kind={line.kind} data-on={on || undefined}><span>{line.kind === 'new' ? '+' : line.kind === 'cut' && on ? '−' : ''}</span><code>{line.text}</code></div>;
      })}
    </div>
  );
}

export function RepairDemo() {
  return (
    <div role="img" aria-label="Illustration: Alice and Bob reserve the last seat at the same moment in three versions of a booking app. The original books both. Fix A books Alice and tells Bob it is sold out. Fix B still books both. Fix A is approved.">
      <Stage<State>
        className="rd"
        width={1168}
        height={356}
        compact={{ below: 720, width: 358, height: 538 }}
        initial={START}
        poster={END}
        script={script}
        cursor={{ at: { wide: { x: 584, y: 340 }, compact: { x: 178, y: 330 } } }}
        fidelity="realistic"
      >
        {(s, _rect, layout) => (
          <>
            {VERSIONS.map(v => {
              const phase = v.id === 'original' ? s.original : s.fixes;
              return (
                <Window key={v.id} title={v.name} className={`rd-window rd-${v.id}`} data-won={(v.id === 'a' && s.ready && s.fixes === 'done') || undefined}>
                  <div className="rd-body">
                    <Booking version={v} phase={phase} approved={s.approved} />
                    {v.code && <Code lines={v.code} shown={s.lines} away={s.ready} />}
                  </div>
                </Window>
              );
            })}
            <span data-target="rest" style={{ position: 'absolute', left: layout === 'wide' ? 584 : 178, top: layout === 'wide' ? 340 : 330 }} />
          </>
        )}
      </Stage>
    </div>
  );
}
