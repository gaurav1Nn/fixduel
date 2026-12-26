# Verified build results

Verified December 26, 2026. This report separates observed execution from configuration-dependent functionality.

| Check | Observed result |
|---|---|
| Business/platform/API tests | 32 passed, 0 skipped |
| TypeScript | Passed strict typecheck |
| Production build | Passed; standalone package includes static assets and owned fixture |
| Browser journeys | 6 passed, desktop and mobile; public restrictions, owner login, approval gate, persisted history and explicit GitHub creation consent |
| Runtime readiness | Node 26.12.1, Chromium and existing local Codex login ready |
| Real model run 1 | Actual baseline failed capacity/replay/identity; candidate A passed 7/7; candidate B timed out and stayed failed |
| Real model run 2 | Both actual patches generated; A changed only a newline and failed 3/7; B passed 7/7, including five overlapping trials |
| Actual Fly.io workers | Create/exec/checkpoint/fork/service/URL/delete verified; original failed 3/7, generated repair passed 7/7, actual screenshot and trace captured |
| Worker cleanup | Final list contained only the private suspended coordinator; no temporary workers remained |
| GitHub publication | Actual Fly OAuth account read, private fixture creation, exact passed Candidate B PR, remote file byte comparison and identical-publication retry verified. PR https://github.com/gaurav1Nn/proof-booking-fixture/pull/1 is open and unmerged. |
| Direct OpenAI API | Adapter and response failure tests complete; no live API call, user intentionally deferred key setup |
| Docker/Linux coordinator browser | Dockerfile supplied; container execution and coordinator-side Linux browser not verified locally |
| Public demo/submission | Not published or submitted |

Actual local runs are `7b407c48-d3fc-41e7-9616-6f8e6ba2cc8c` and `0e1fe0ef-8911-4284-86f2-e28337645328`. Reports and artifacts are under `.proof/artifacts/`; cloud screenshot/trace are under `.proof/cloud-evidence/`. These synthetic rehearsal records are local delivery data and are excluded from Git and the standalone deployment package.

The second run uses a stronger suite revision that also checks identical replay booking IDs, distinguishes infrastructure/inconclusive failure from observed overselling, and records a two-browser reservation interaction. Old evidence retains its original suite digest and must never be relabelled as a newer evaluation.

## Independent review and corrections

A fresh reviewer inspected functionality and security. Regression checks now cover history pagination bypass of job admission, restart recovery, SIGTERM-ignoring commands, partially created workers, invalid JSON classified as infrastructure failure, preview disposal, exact release manifests, destination changes and publication of the wrong candidate. GitHub source checks use the immutable head SHA for both application files, and publication is serialized per run.

Local mode is explicitly for owned, reviewed development fixtures. Node permissions and sanitized environment reduce accidental access but are not hostile-code isolation. Cloud worker separation was verified; coordinator-side Linux browser sandbox compatibility remains a deployment validation step. General arbitrary repository execution is not offered.

Only one trusted coordinator process may own a database. OpenAI key collection remains deferred. GitHub OAuth and an owned private fixture repository are connected, and the user explicitly approved its creation and one unmerged PR. The main application’s public deployment and event submission remain pending. The existing ChatGPT subscription does not imply API credit.

## GitHub live verification

Connected account `gaurav1Nn` was verified through the OAuth gateway on `proof-coordinator`. A real production-browser connection check also succeeded. GitHub credentials stay at Fly.io; the local app proxies requests through the trusted coordinator.

Private repository https://github.com/gaurav1Nn/proof-booking-fixture contains the original two synthetic baseline files. PR #1 changes only `booking.mjs`. Its remote head bytes match the evaluated Candidate B patch SHA-256 `dc04d30f615b7cdaf0653fd33b28d3259de24aafbd150c29cce49712b8bbcc49`. Seven checks passed in a fresh re-evaluation. This reused the genuine prior model-generated candidate and did not fabricate a new generation attempt. Publication run is `0e0178e6-570f-46a6-b20a-ae8c904c048f`.

The initial file upload exposed Sprites' 8192-byte argument limit. Request chunking now respects it and has a regression test. Only the missing file was added during recovery; existing content was verified, not overwritten. The same approved publication returned the existing PR on retry. Review regressions cover changed baseline bytes, proposal/run mismatches, conflicting environment destinations and read-only repository permissions. The main Proof source repository was not published by this fixture test.
