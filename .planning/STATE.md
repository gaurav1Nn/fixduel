---
gsd_state_version: "1.0"
status: unknown
stopped_at: context exhaustion at 81% (2026-12-28)
last_updated: "2026-12-28T06:57:50.519Z"
state_head: 8786da60830d6088b9d019b58977347b62efb7c3
---

# Project state

Updated December 28, 2026.

Phase 4 adds the read-only /demo, repair drafts from failed monitoring and replays, a private Usage page, opt-in Sprite repository workers and hosted validation. The [walkthrough](../docs/PHASE-4.md) explains the execution boundary. The [submission kit](../submission/README.md) includes the pitch, social draft and a 72-second captioned recording.

Phase 4 verification passed 273 automated tests, 96 desktop and mobile browser checks, production build, type checking, local readiness checks and local rehearsal of the hosted verifier. The worker protocol ran the eight pricing checks and TypeScript in separate local directories using simulated cloud provisioning. Actual cloud resources and the live connector were not exercised in this pass.

Phase 3 is implemented locally. See `docs/PHASE-3.md` for the owner inbox, daily standup, repository notes, opt-in monitoring, voice drafts, release readiness, impact analysis and manual rollback planning. The server checks approved revisions without a browser or model call. Release review uses local evidence and keeps publication under owner control.

Phase 3 verification passed 248 automated tests and 82 desktop and mobile browser checks, plus production build, type checking and local readiness checks. The packaged server detected a new approved commit with the dashboard closed. The earlier genuine pricing repair passed all six release checks. Browser speech recognition was simulated. No new live inference, remote writes or deployment took place.

Phase 2 is implemented locally. See `docs/PHASE-2.md` for report-specific checks on owned pricing and booking, the optional Codex QA planner, regression memory, GitHub issue drafts, the interactive pricing challenge, root cause analysis, on-demand CI investigation and repository maps. Phase 2 verification passed 224 automated tests and 62 desktop and mobile browser checks, including a packaged-server regression replay. Build, type checking and readiness checks passed. This pass used controlled CLI and connector responses for external boundaries. No new live model calls or remote writes were made.

The earlier local reliability pass added durable execution ownership across the API and CLI, preserved active work during recovery, propagated cross-process cancellation and held admission through cleanup. It fixed quoted filenames, rehearsal reports and recording publication. See `docs/LOCAL-RELIABILITY-FIXES.md`.

Fixduel is implemented as a supervised Next.js/TypeScript repair workbench with a durable SQLite coordinator. Booking includes reproduction, two repair strategies, fixed external/browser checks, evidence review, owner approval and GitHub PR publication. Earlier delivery records contain live model, cloud-worker and private GitHub-connector verification. Those are historical observations, rather than proof that the current app is publicly hosted.

Repository-dashboard Phase 1 is complete. Approved profiles freeze source commits, editable/protected files, criteria, suites and execution limits. Local Codex runs support bounded retries, fresh-copy verification, multi-file patches and approval-bound publication to a registered destination.

The six subsequent local improvements add pricing/receipts alongside booking, attributed repair explanations, candidate comparison, identical-patch disclosure, owner-only complete evidence exports and a recorded local walkthrough. A genuine Codex pricing run verified both strategies on attempt one, changing two files and passing all eight business scenarios plus project checks twice. See `docs/LOCAL-IMPROVEMENTS-DELIVERY.md` for usage, timing and artifacts.

Remaining event work is live verification of the new worker integration, current hosted Sprite and connector validation, authorized publication of code and demo, sharing, and submission. Box export, broad platform support and automatic release remain deferred.

December 26 research and ROADMAP.md preserve historical proposals. Current execution is tracked in `docs/superpowers/plans/2026-12-27-repository-dashboard.md` and `docs/superpowers/plans/2026-12-27-local-improvements.md`. Existing uncommitted workspace work is preserved.

## Session

**Last session:** 2026-12-28T06:57:50.513Z
**Stopped at:** context exhaustion at 81% (2026-12-28)
**Resume file:** None

## Phase 5 first delivery

The owner authorized building the shared skill, simulation and PR review direction on December 28, 2026. The first working delivery adds the private PR reviews dashboard, immutable imported skill prompts, explicit skill approval, versioned review policies and deterministic evidence scoring. Existing Déjà Bug PR checks now persist assessments for approved policies. Missing audits remain pending and no score or ready verdict is manufactured.

Configuration hashes are captured in new pattern checks. Old checks cannot acquire a new destination or configuration. The watcher rechecks unchanged PR heads when configuration changes. Reports preserve history and mark superseded policy, skill, source and note evidence outdated. Skills are discovered from registered checkout folders or explicitly configured server roots. Discovery imports SKILL.md only and executes no prompt, script or companion reference.

The master execution plan is `docs/PHASE-5-MASTER-PLAN.md`; the current guide is `docs/PHASE-5.md`. Broader durable PR jobs, merged-code reviews, isolated simulation workers, actual audit execution, production-shaped datasets and GitHub reporting remain planned. Existing temporary-directory pattern tests are not an operating system sandbox. No production database access, new model inference, paid worker provisioning, publication or merge occurred in this delivery.

Verification passed the full 341-test suite, a final rerun of all 17 pattern tests including the newly added configuration-change check, 25 skill/policy/review tests, type checking and the production build. The final browser invocation passed all 114 desktop/mobile checks, including the 12 new review cases. Browser invocations now get a fresh database so old urgent assignments do not hide new test assignments. Existing Inbox assertions remain unchanged. Prior workspace edits were preserved.

## Phase 5 isolated execution delivery

The next execution phase is implemented with test-driven development. It adds automatic head/base discovery, immutable proposed-merge snapshots, a durable leased queue, cancellation, bounded recovery/retries, frozen external commands and datasets, repeated baseline/merged execution, mutation result handling and private source-bound reports. Polling remains active during long jobs. Force-push A→B→A observations safely retire obsolete work and can reuse identical completed evidence. Invalid current configuration immediately makes retained execution evidence outdated.

Docker workers run non-root with no outbound networking, read-only inputs/root, restricted privileges, bounded scratch, CPU, memory, swap, processes and time. Cleanup failures persist in SQLite and block fresh workers until recovered. The production launcher resolves relative manifest paths before the packaged server changes its working directory. GitHub polling tests use controlled provider responses; no live GitHub write or production access occurred.

Local setup installed Docker, Colima and Lima, started the dedicated `fixduel` Linux VM and built a pinned worker image containing the installed Node/TypeScript toolchain. A private manifest was generated from both existing approved repository profiles. New local runtime, manifest and shared skill-root settings were appended to `.env.local` without replacing existing values. The VM remains running for local use. Automatic execution still requires per-repository owner opt-in and an approved policy.

Final verification passed 461 tests, all 128 desktop/mobile browser checks, TypeScript checking, the production build and diff checks. Earlier timing failures coincided with a confirmed 715-second macOS idle sleep. Unchanged assertions passed on full reruns with test-process idle-sleep inhibition. Live isolation checks passed, and a synthetic PR workflow used 16 real Docker workers to prove an overcharge regression, verify a correction, detect deliberate mutations, mark prior evidence stale and confirm cleanup. The corrected report remains incomplete for eight unrun categories. No new model inference or paid cloud worker was used.

See `docs/PR-EXECUTION.md`, `docs/evidence/pr-sandbox-live.json` and `docs/evidence/pr-workflow-live.json`. Automatic model-based Codex/Claude audits, companion skill reference execution, actual Clean Fanatics Convex/native dependency integration, generated production-shaped datasets, historical production replay and GitHub report publication remain later milestones.
