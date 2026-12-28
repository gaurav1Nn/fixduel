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
