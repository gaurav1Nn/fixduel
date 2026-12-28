# Test plan

Personal AI release engineer ("Proof") · based on the code as it stood on December 26, 2026, 21:45 IST.

This file explains what we test, how to write a test, and in what order. The individual cases are in [TEST-CASES.md](TEST-CASES.md). The code is still changing, so recheck a case's status before working on it.

## 1. What we are proving

The product makes one promise: when it says a repair works, the repair works, and nothing is published without approval. The most serious bugs are therefore:

1. **False result.** A bad patch is shown as passing, or a bug is shown as reproduced when it was not.
2. **Unapproved write.** Something reaches GitHub that the owner did not approve.
3. **Leaked access.** Model-written code or a visitor reaches a secret.
4. **Runaway cost.** A job or Sprite keeps going after it should stop.

## 2. Where we are now

`npm test` runs 14 tests: 12 pass and 2 fail. `npm run typecheck` fails with one error, caused by the second failure below. There are no dashboard browser tests yet, although `npm run test:e2e` is defined.

### Problems to fix first

| # | Problem | How we know | Case |
|---|---|---|---|
| 1 | An active run is missed once 50 newer runs exist, so a second job can start. `Store.queue` only checks the latest 50. | Existing test fails | RUN-02 |
| 2 | Interrupted runs are not recovered after a restart. `recoverInterrupted` does not exist yet. | Existing test fails | RUN-05 |
| 3 | If the booking app cannot be reached, every check is marked failed and no infrastructure error is set. On the baseline, the orchestrator would read this as "bug reproduced" and start paying for repairs. | Ran the evaluator against a dead address | EVAL-01 |
| 4 | If a Sprite is created but its first command fails, it is never deleted or recorded. | Ran a job with a stubbed Sprites API: no `DELETE` was sent | RUN-06 |
| 5 | If the branch is created but opening the PR fails, every retry fails with "A different branch already uses this publication name." | Ran publishing against a stubbed GitHub that gives each new commit a new SHA, as real commit timestamps do | PUB-05 |
| 6 | Any state change is allowed, including `awaiting_approval` straight to `published`. | Called `Store.transition` directly | RUN-03 |
| 7 | GitHub tokens (`ghp_...`) and `Bearer` values are not removed from error messages. | Called `publicError` with fake tokens | SEC-04 |
| 8 | The suite digest is made from a handwritten label, not the checks. Editing a check does not change it. | Read `src/core/evaluator.ts` | EVAL-03 |
| 9 | The preview Sprite is never deleted. With the coordinator it uses two of the three Free slots, so the next run cannot create both candidates. | Read `src/core/orchestrator.ts` | RUN-08 |
| 10 | Chromium runs as the coordinator's own user, not the restricted user the architecture requires. | Read `src/core/evaluator.ts` | SEC-01 |
| 11 | Codex receives all of the coordinator's environment variables, including any owner or Sprite token set there. | Read `src/core/process.ts` and `src/agent/repair.ts` | SEC-02 |

### What already looks good

We ran the booking checks against versions of the app whose answers we already knew:

| Version of the app | Runs | Result |
|---|---|---|
| Original buggy app | 5 | Failed `race`, `idempotency` and `identity` every time |
| Correct fix using one SQL statement | 1 | Passed all seven checks |
| Correct fix using a queue | 1 | Passed all seven checks |
| Rejects every booking | 1 | Failed |
| Answers correctly but saves an extra booking | 1 | Failed `race` |

This was done with a throwaway script on the local backend. Cases `META-01` to `META-04` turn it into permanent tests.

## 3. Two separate sets of tests

| | Product tests | Golden suite |
|---|---|---|
| Question | Does our release engineer work? | Does the booking app follow the booking rules? |
| Where | `tests/` | `src/core/evaluator.ts` |
| Runs | When we change the code | During every repair job |
| A failure means | We have a bug | On the baseline, the bug is reproduced. On a candidate, the patch is rejected. |

The golden suite decides every verdict, so it needs its own tests. Those are the `META-*` cases.

## 4. Levels and files

| Level | What it covers | Where to write it | Command |
|---|---|---|---|
| Unit | Policy, state rules, parsing | `tests/domain.test.ts`, `platform.test.ts`, `http.test.ts` | `npm test` |
| Integration | Orchestrator, publishing and evaluator, with a real temporary SQLite file and stubbed network | New: `tests/orchestrator.test.ts`, `publish.test.ts`, `evaluator.test.ts`, `routes.test.ts` | `npm test` |
| Golden | Booking rules, checked during every repair job | `src/core/evaluator.ts` | Runs through `tests/booking.test.ts` in `npm test` |
| E2E | Dashboard in a browser | New: `tests/e2e/*.spec.ts` and `playwright.config.ts` | `npm run test:e2e` |
| Live | Real Sprites, model and GitHub. Costs money. | `scripts/smoke.ts` (local app, real model), `scripts/cloud-smoke.ts` | Run by hand |
| Manual | Rehearsal and submission | Checklist | By hand |

The unit tests use Node's built-in `node:test`. When adding the Playwright config, set `testDir` to `tests/e2e` so Playwright does not try to run them too.

Stub only what is outside our control: Sprites, GitHub and the model. Keep SQLite real, because saving and restart recovery are what we need to prove.

## 5. How to write a test

1. Pick a case from TEST-CASES.md and put its ID in the test name.
2. Write the test before the fix.
3. Run it and watch it **fail for the expected reason**. A typo is not the right failure. If it passes immediately, the behavior already works, so check that the test can fail at all.
4. Write the smallest change that makes it pass.
5. Run `npm test` and `npm run typecheck`.

Every test has three parts: **arrange** the starting state, **act** once, **assert** the result.

```ts
// tests/domain.test.ts already has these imports, makeStore and input.
test('RUN-03 a run cannot jump from approval to published', () => {
  // Arrange
  const store = makeStore();
  const run = store.create(input);

  // Act and assert: the change is refused
  assert.throws(() => store.transition(run.id, 'published'));

  // Assert: the stored state did not change
  assert.equal(store.require(run.id).status, 'awaiting_approval');
});
```

This test fails today because of problem 6, which makes it a good first one to try. A second example, for problem 3:

```ts
// tests/evaluator.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/core/evaluator';

test('EVAL-01 an unreachable app is an infrastructure error, not a reproduced bug', async () => {
  const result = await evaluate('http://127.0.0.1:1', 'token');

  assert.equal(result.passed, false);
  assert.ok(result.infrastructureError);
});
```

### Rules for good tests

| Do | Avoid |
|---|---|
| Test one behavior, with a name that states it | `test('publish works')` |
| Check the stored state as well as the response | Trusting an HTTP 200 or a screenshot |
| Give each test its own temporary folder | Tests that depend on running order |
| Wait for a condition, such as "status is ready" | Fixed sleeps |
| Check business results, such as "one active booking" | Checking for a lock or transaction. Any correct fix must pass. |
| Fix the code when a valid test fails | Skipping it, loosening it, or retrying until green |

## 6. The booking race

The race check sends two bookings together, checks that the requests overlapped, and then checks the stored bookings. Keep three things true if you change it or the fixture:

- **The buggy fixture needs its `await` between the check and the insert.** `node:sqlite` calls are synchronous. In a separate experiment, a handler without that gap never oversold in 50 overlapping trials. With a 5 ms gap it oversold in all 50.
- **Overlap alone proves nothing.** The handler without a gap overlapped every time and never failed. The failing baseline is what shows the check can catch the bug.
- **"Not oversold" is not enough.** Rejecting everybody also avoids overselling, so the check must also require one success.

## 7. Order of work

1. **Now:** fix problems 1 to 8 with their tests. They need no cloud account.
2. **Before using Sprites:** fix problems 9 to 11, then run the `PLAT-*` and `SEC-*` live cases.
3. **Before the public demo:** `PUB-*`, `UI-*` and `DEMO-*`.
4. **December 31 to January 1:** `REH-*`.

If time runs short, drop P2 cases, then P1. If a P0 case cannot be finished, remove that feature from the demo instead of skipping its test. For example, offer the patch as a download instead of publishing it.

## 8. Safety

- Use only synthetic users and a throwaway GitHub repository.
- For secret tests, plant a fake value such as `CANARY_DO_NOT_LEAK` and search for it. Never use a real key.
- After each live run, list the Sprites in the account. Stopped ones still count towards the Free limit of three.
- Keep live scripts out of `npm test` so they cannot spend money by accident.

## 9. Decisions needed

| Question | Suggestion |
|---|---|
| "Bug not reproduced" and timeouts are both shown as `failed`. ROADMAP.md asks for separate outcomes. | Keep the status, add a reason field, and show it as the label |
| Anyone who can open the app can read every run, report and artifact. Is that intended? | Yes for synthetic demo runs only. Mark public runs explicitly. |
| How long should the preview Sprite stay up? | Delete it when the next run starts, or after a time limit |
| Are 5 race trials enough? | Yes for the demo, because the fixture failed every time we ran it |
| May the local backend be used on the deployed site? It runs model-written code on the coordinator. | No. Refuse to start a run. |

## 10. What passing will not prove

- Race trials cover the timings we tried, not every possible timing.
- The suite reads state through the app, so a deliberately dishonest app could fake it. This version supports only our own fixture.
- Stubs cannot show how Sprites, GitHub or the model behave on demo day. Only live runs and rehearsals can.
