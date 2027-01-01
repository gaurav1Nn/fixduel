# Continued local reliability review

The user authorized continued repairs on December 27, 2026. Preserve the existing feature workspace and all unrelated edits. Keep work local, with no new inference, cloud resources, remote publication or deployment required for regression testing.

The first confirmed defect crosses the CLI, SQLite store and dashboard. A CLI run has its own AbortController and in-memory job map, while startup recovery and cancellation in a second process only inspect/update the run row. Consequently, recovery can interrupt live work, a cancelled run can keep consuming model time, and another process can admit overlapping work while cleanup remains active.

Fix approach: store a short-lived execution claim in SQLite with a unique token, local process identity and heartbeats. Recovery preserves a live claim, cancellation reaches the owning controller through polling, and admission remains blocked until the owner finishes cleanup and releases its claim. Existing unclaimed historical runs remain recoverable. Tests reproduce the bug through separate store connections and actual child processes, without model calls.

Continue auditing source, setup, evidence and recording behavior. Add only reproducible fixes with business-level regression tests. Record observed outcomes and remaining external work here at completion.

## Corrections

- API starts and the local rehearsal reserve ownership atomically with queuing. Existing databases gain a separate claim table without rewriting run records. Recovery skips live owners, and a dead owner's claim is recovered without requiring the observing server to restart.
- Cross-process cancellation reaches the owning AbortController. The owner retains admission through child settlement and cleanup. A duplicate executor rejects before it can overwrite the live owner's status.
- A local signal abort persists cancellation even when no other process first changed the database. Failed deferred startup cannot leave a permanently queued job.
- A delayed heartbeat from a still-live local process does not admit overlapping work. Local liveness takes precedence over the timer, including laptop suspension. The expiry regression uses a previous-machine claim, because a missing timer update alone does not establish that a local owner died. Dead local processes are detected immediately.
- Git-quoted spaced and UTF-8 paths render as their actual repository filenames, while all hunk lines remain present.
- Rehearsals for a repository other than pricing require that repository's bug report, and titles use its actual registered name. They cannot silently receive the pricing scenario.
- Recording publication stages both WebM and MP4 with captions and metadata. Encoding failure preserves the previous published files. Caption timing begins when the video page is created, using a monotonic clock. FFmpeg is an optional recording prerequisite, with no new npm dependency.

The regression suite uses explicitly synthetic proposals and encoder-boundary data where needed. The production recording replay uses the previously saved genuine Codex run. No new model inference is part of these repairs.

## Observed verification

| Check | Result |
| --- | --- |
| Full automated suite | 184 passed, zero failures or skipped tests |
| Desktop/mobile browser journeys | 36 passed |
| TypeScript | Passed after the production build completed |
| Production build | Passed without compiler warnings |
| Local readiness doctor | Node, Chromium, saved Codex login, local execution and owner-development mode ready |
| Diff whitespace check | Passed |
| Real child-owner regression | Live owner preserved, killed owner recovered, next run admitted |
| Recording command | Completed against the existing genuine pricing run with zero new inference or remote writes |
| Recording formats | WebM and H.264 MP4 both 63.040 seconds; MP4 has no audio stream |
| Original booking/pricing checkouts | Clean Git status |

The refreshed recording includes the same genuine run `c0781f9a-71ae-4e68-9cad-9fe53f3f83c5`. Its nine scenes, captions and source metadata were regenerated together with both video formats. A frame showing both verified source-file changes was inspected.

Validation logs are in `/private/tmp/reliability-tests-final.log`, `/private/tmp/reliability-browser-final.log`, `/private/tmp/reliability-typecheck.log`, `/private/tmp/reliability-build-final.log`, `/private/tmp/reliability-doctor.log` and `/private/tmp/reliability-recording-final.log`.

All work remains local and uncommitted on `completion/fixduel-release`. Generic Sprite execution, public hosting, remote publication and hackathon submission remain separate delivery work. This review does not assert that every possible defect has been eliminated.
