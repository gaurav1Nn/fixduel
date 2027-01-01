# Phase 5 execution plan

The owner authorized implementation on December 28, 2026. The product will evaluate pull requests using approved skills and business decisions, isolated execution and reproducible evidence. A score describes completed checks. Required failures block readiness and missing required checks prevent a score.

The first deliverable connects a skill library, an approved review policy and durable assessments to the existing Déjà Bug watcher. It deliberately records incomplete assessments while broader test workers remain unimplemented. Existing local pattern checks retain their current execution limits. This delivery does not claim that a local temporary directory provides an operating system sandbox.

The implementation uses Next.js, TypeScript and the existing SQLite store. No new dependency is required for the first deliverable. Existing workspace edits are retained. Owner approval remains required for external publication and repair execution.

| Work | Files and acceptance criteria | Status |
|---|---|---|
| Skill library | `src/repository/skill-library.ts`, `skill-types.ts`, `tests/skill-library.test.ts`. Discover configured local SKILL.md files, deduplicate identical content, retain immutable snapshots and require approval for each changed prompt. Never execute a skill while importing it. | Implemented |
| Evidence policy | `src/repository/review-policy.ts`, `review-types.ts`, `tests/review-policy.test.ts`. Validate required categories, calculate deterministic scores and bind results to source, skills, policy and dataset digests. Missing evidence has no score. | Implemented |
| Review persistence | `src/repository/pr-review.ts`, `pr-review-types.ts`, `tests/pr-review.test.ts`. Save policies with optimistic concurrency, reject unapproved skills, retain review history and identify stale policy or source results. The browser cannot submit test results. | Implemented |
| Owner workbench | `src/app/api/repositories/reviews/route.ts`, `src/components/pr-reviews.tsx`, its CSS and browser tests. Preview imported prompts, approve skills, save policy and inspect category results. Authenticate and validate all mutations. | Implemented and verified |
| Automatic assessment | `src/repository/bug-patterns.ts`. After a watched PR is checked, record the observed regression evidence for repositories with an approved policy. Broader categories stay pending. Reassess existing evidence when policy or skill approvals change. | Implemented |
| Independent review | Run tests, type checking, production build and browser checks. A fresh reviewer inspects correctness and boundaries. Document measured results and remaining work. | Passed, including all 114 browser checks |

The next execution phase is now implemented. Its source modules are `pr-jobs.ts`, `pr-automation.ts`, `pr-workspace.ts`, `pr-source-sync.ts`, `pr-manifest.ts`, `pr-sandbox.ts`, `pr-sandbox-recovery.ts`, `pr-results.ts`, `pr-executor.ts`, `pr-scheduler.ts` and `pr-service.ts`. The owner API and dashboard expose discovery, execution, cancellation, retries and source-bound evidence. Setup tools generate an external manifest from approved checks and build an offline-pinned Node/TypeScript worker image. The [execution guide](PR-EXECUTION.md) records the configuration and verified boundary.

The broader milestones remain distinguishable below.

1. Implemented a durable queue with head/base identities, cancellation, retries, supersession, recovery and immutable proposed merge preparation. Added A→B→A observation ordering and safe report reuse. Discovery keeps running during long execution.
2. Implemented trusted external checks and Docker workers with resource, network, filesystem, privilege and time restrictions. Live verification confirmed the boundary and cleanup. Workers receive no coordinator credentials. Fork code is excluded from this execution path.
3. Implemented registration from approved repository checks and support for mutation contracts. Two existing local repository registrations now have a generated private manifest. Actual Clean Fanatics Convex/native integration still needs its dependency image and approved verification commands. Companion skill reference import remains part of model execution work.
4. Add approved business-rule snapshots and Codex/Claude review adapters. Pin skill versions and relevant references, treat repository content as untrusted context and collect public findings with reproducible evidence. Use provider-supported authentication. Record provider tokens separately and enforce admission budgets without promising exact subscription accounting.
5. Add two copies of an approved synthetic dataset, a controllable clock and simulated external providers. Compare the baseline with the proposed merged code using the same seed and event sequence. Preserve rules that intentionally change and classify existing failures separately.
6. Add a real isolated Convex backend for integration, concurrency and scale verification. A mock Convex pass cannot establish production resource usage, real payment delivery or native UI behavior.
7. Add a separate approved extraction process for production statistics or sanitized historical fixtures. Preserve relationships and rare cases, record dataset hashes and keep production credentials outside every PR worker. Synthetic-first is the initial dataset policy.
8. Publish checks and evidence links only after GitHub reporting is enabled by the owner. Refresh when either PR head or target base changes. Repair duels retain a separate approval step. No automatic merge.

Verification must cover changed prompts losing approval, rejected path escapes, cross-project isolation, concurrent policy changes, stale base/head/policy/dataset evidence, required failures despite high scores, missing checks, real regression evidence, visitor access, and accessible desktop/mobile use.

The first slice is complete only when the owner can use it through the dashboard, reports survive restart, automated pattern checks feed reports, and all relevant tests pass. Later milestones above remain planned until their execution and verification are recorded.

The first slice is implemented and verified. The full automated suite passed 341 tests. Final focused runs passed 17 pattern tests and 25 skill, policy and review tests. Type checking and the production build passed. The final full Playwright invocation passed all 114 desktop and mobile checks using a fresh database. Independent review led to regression tests for destination/configuration binding and false stale reports. A discovery regression also verifies that special files cannot block skill import. The current user guide is `docs/PHASE-5.md`.

Live execution of the subsequent phase passed on a dedicated local Colima Linux VM. The direct sandbox verifier confirmed its boundaries and resource controls. The workflow verifier ran two synthetic PR identities through 16 actual Docker workers, caught a regression, detected deliberate mutations, invalidated prior source evidence and confirmed cleanup. No production data, live GitHub mutation or model inference was used. Final expanded suite verification is recorded in the project state.

The final execution-phase run passed all 461 tests and 128 desktop/mobile browser checks, plus the production build, type checking and diff validation. The packaged startup regression verifies relative manifest resolution. Local manifest/image/socket/scratch settings are configured for both existing approved repositories, with automation still controlled by the owner's per-project opt-in. Earlier workspace work, including concurrent duel UI changes, remains preserved.
