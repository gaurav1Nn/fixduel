# Repository adapter validation

Scope: Proof only. Clean Fanatics was not tested or changed. The permanent parent Proof working tree has independent uncommitted work; this delivery preserves it on a separate branch.

## Verified behavior

- `npm test`: 65/65 tests pass after the final review fix pass.
- `npm run typecheck`: passes.
- Production build: passes; packaged Next standalone app retained.
- `PROOF_TEST_PORT=3317 npm run test:e2e`: 12/12 desktop/mobile tests pass, including sustained two-second network responses and navigation during a pending action. Port 3100 was occupied by the parent's app and was left alone.
- Three synthetic regression cases pass the full CLI integration with explicitly labelled scripted proposals. Each runs an actual TypeScript check over JavaScript, unit tests, build and eight external acceptance scenarios, then repeats verification in another source snapshot.
- Real local Codex generation: quantity-receipt synthetic case, baseline 1/8 checks passing, two independently generated distinct two-file repairs, both 8/8 passing and both passing fresh-copy verification. One attempt each, 125293 reported tokens total, 48.4 seconds. Authenticated through the existing ChatGPT Codex login; no API key was used.

The saved live model run preceded the final reporting, cache isolation and review fixes. Those final changes have automated regression coverage. It is saved historical evidence, not a claim that another model run occurred after every refinement.

## Independent review

A fresh reviewer found three Important issues: action callbacks could refresh a previous selection, overlapping polling could starve slow responses, and thrown model errors could mark unknown usage as zero. All were fixed with regression coverage. The sustained-latency browser test failed before its fix. Selection identity was pinned by a failing gate test; timing-based browser action tests were supplementary and did not reproduce consistently before the guard.

The review also prompted separate HOME/TMPDIR directories for baseline, each attempt and independent verification, plus real-path separation of acceptance suites. New regressions failed before both fixes, then passed. Returned usage is recorded even if cancellation or changed suite contents invalidate the patch; usage from a thrown/unfinished call remains unknown. No second reviewer was invoked after the one consolidated fix pass.

## Decisions and practical limits

1. Deliver generic repository repairs through an owner-operated CLI first. This avoids arbitrary repository execution through public endpoints; generic dashboard editing is later work.
2. Preserve the parent's independent uncommitted implementation on its existing branch. This prevents lost source/tests; reconciliation is still required before replacing that working tree.
3. Include intentional tracked Git files even if an ignore pattern matches. Ignored untracked files and local edits are omitted; owners must remove tracked secrets from their approved inputs.
4. One independently verified strategy is sufficient for an overall verified result. Failed alternatives remain visible and do not block a valid repair.
5. Keep the single-coordinator, owned-code local scope. Login throttling resets on restart; untrusted repositories require a separate credentialed VM/Sprite. Separate HOME directories do not make same-user processes a security sandbox.
6. Identify access as the Codex subscription CLI rather than assert an unreported underlying model version. Exact model reproduction is unavailable in this slice.

Token limits stop additional calls after reported consumption; a call can overshoot the ceiling. No hard dollar cap is available through the subscription CLI. GitHub/Sentry intake, mobile, real staging, scheduling and generic Sprites-hosted UI flows remain later work. No new PR, deployment or event submission was made.
