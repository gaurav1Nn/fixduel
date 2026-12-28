# Local repair improvements implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Deliver all six approved local improvements with genuine saved repair evidence and a reviewable demonstration.

**Architecture:** Extend the existing approved-profile engine and owner dashboard. Derive comparison and factual explanation from saved evidence, add a private self-contained HTML export, and record the real production UI against a saved Codex run.

**Tech Stack:** Next.js, TypeScript, Node 24+, SQLite, Playwright and authenticated local Codex.

**Spec:** `docs/LOCAL-IMPROVEMENTS-SPEC.md`

## Global Constraints

- Preserve all pre-existing workspace changes. Work in the existing feature workspace on `completion/fixduel-release` so the uncommitted Phase 1 remains available.
- No new dependencies, cloud execution, remote writes or deployment.
- Existing tests and fixed acceptance rules remain unchanged.
- Real inference uses authenticated local Codex only. Model failures must remain visible.
- Reports require owner authentication and escape untrusted content. Missing historical data stays unavailable.

## Review Focus

- A stale or modified patch must never receive a recommendation or a verified export label.
- A public run must not expose private report downloads, host paths or unescaped executable markup.
- Failed/incomplete attempts and missing historical metrics must stay distinguishable from zero.
- Profile setup must preserve existing catalog entries and refuse to overwrite source directories.
- Agent explanations must remain attributed claims, independent verdicts remain fixed checks, and recordings must disclose replayed evidence.

### Task 1: Second approved pricing repository

**Files:** `src/repository/pricing-profile.ts`, `scripts/register-pricing.ts`, `tests/pricing-profile.test.ts`, `package.json`.

**Interfaces:** `preparePricingProfile(directory:string)` produces `{profile,catalog,source,revision}` using the existing pricing demo and fixed eight-scenario suite. The setup script can append a registration to an existing catalog without losing entries.

- [x] Write and run a failing integration test. The baseline fails, a two-file correction passes all eight scenarios plus typecheck/unit/build twice, and existing source/catalog entries survive setup.
- [x] Implement profile creation and registration using current demo machinery, with explicit overwrite refusal.
- [x] Run `node --import tsx --test tests/pricing-profile.test.ts` and confirm pass.

### Task 2: Repair explanations and comparison model

**Files:** `src/repository/review.ts`, `src/repository/engine.ts`, `src/repository/codex.ts`, `src/repository/dashboard.ts`, `tests/repository-review.test.ts`, `tests/repository-codex.test.ts`.

**Interfaces:** `reviewRepository(run:Run)` returns observed failures, candidate metrics, recommendation and explanation. Proposal/attempt records gain optional attributed explanation and elapsed duration. Old records continue to load.

- [x] Write failing tests for verified selection, stale patch exclusion, deterministic ties, missing metrics and unverified output.
- [x] Write a failing parser test for attributed public explanation while retaining legacy proposal compatibility.
- [x] Implement derived review, bounded explanation parsing and attempt timing. Keep selection controlled by the owner.
- [x] Run review, Codex and repository dashboard tests and confirm pass.

### Task 3: Complete private evidence export

**Files:** `src/repository/evidence.ts`, `src/app/api/runs/[id]/evidence/route.ts`, `tests/repository-evidence.test.ts`.

**Interfaces:** `renderRepositoryEvidence(run:Run,events:RunEvent[]):string` renders self-contained HTML. Owner-only GET returns an attachment for repository runs.

- [x] Write failing tests for visitor denial on a public run, complete frozen evidence, exact patch text after HTML decoding, and executable markup/host-path exclusion.
- [x] Implement escaped, redacted report content with explicit missing-data and generation labels.
- [x] Run evidence tests and confirm pass.

### Task 4: Dashboard comparison and explanations

**Files:** `src/components/repository-review.tsx`, `src/components/repository-run-view.tsx`, `src/app/globals.css`, `tests/e2e/repository.spec.ts`.

**Interfaces:** UI consumes `reviewRepository` and links to the owner-only export route. No browser action changes selection from a recommendation alone.

- [x] Add failing desktop/mobile browser assertions for explanation attribution, comparison metrics, recommendation, export and retained selection.
- [x] Implement overview comparison and per-candidate explanation using existing dashboard styles and accessible controls.
- [x] Build production and run repository browser tests, then confirm pass.

### Task 5: Genuine local rehearsal

**Files:** `scripts/rehearse-local.ts`, `.proof/local-rehearsal/` private artifacts.

**Interfaces:** The rehearsal creates a normal durable approved run and invokes `executeRepositoryRun` without an injected agent. The saved run must say `generation:codex`.

- [x] Register the pricing profile alongside booking without changing other environment settings.
- [x] Execute real Codex repair against the pricing baseline, and verify both multi-file repair and fresh-copy business/check evidence from persisted data.
- [x] Save observed usage, timing, source and patch hashes. If inference is unavailable, report the actual blocker without substituting scripted success.

### Task 6: Recorded walkthrough and delivery

**Files:** `scripts/record-local-demo.mjs`, `demo/local-repository-walkthrough.webm`, `demo/local-repository-walkthrough.vtt`, `docs/LOCAL-IMPROVEMENTS-DELIVERY.md`, `README.md`.

**Interfaces:** Recorder reads the real saved run through the production owner UI, shows visible replay captions, and creates video, screenshots and transcript without inference or remote writes.

- [x] Record intake/source, observed failure, comparison, explanation, attempts and multi-file diff from the genuine rehearsal.
- [x] Inspect desktop/mobile screenshots and the recorded video frames.
- [x] Run full automated tests, typecheck, production build and all browser journeys. Obtain the required fresh final code review and fix material findings with regression tests.
- [x] Document exact results, artifact locations, commands and limitations. Update the current-state documentation to remove obsolete approval claims.

## Execution record

The prior list of six improvements and the user's request to implement all of them authorize execution. No repeated implementation approval is required. Preserve the dirty workspace without commits that sweep in unrelated work. Final review covers actual changed/new files because the existing uncommitted delivery cannot be represented by a clean branch range.

Completed December 27, 2026. Genuine Codex rehearsal, registered pricing profile, explanations, owner evidence export, verified comparisons and recorded walkthrough are delivered. Final results and review fixes are recorded in `docs/LOCAL-IMPROVEMENTS-DELIVERY.md`. No cloud worker, remote write, deployment or new model call during recording was used.
