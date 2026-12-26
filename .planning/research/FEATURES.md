# Feature landscape

Personal AI release engineer · researched December 26, 2026

Evidence confidence is **MEDIUM**, assigned by the GSD `websearch --verified` classifier. Product requirements below are recommendations awaiting approval. Runtime performance and repair success remain untested.

Build a narrow release decision tool for small Next.js/TypeScript repositories. Its distinguishing result is a measured failure-to-pass transition, two real candidate patches, unchanged independent acceptance checks, and browser evidence. Multiple agents alone are insufficient differentiation.

## Proposed MVP

| Priority | Feature | Externally observable completion | Complexity |
|---|---|---|---|
| Must | Public repository or curated demo intake | Show repository, source commit, bug report and supported commands. Reject unsupported stacks before spending on repair. | Medium |
| Must | Confirm expected behavior | User sees and approves business acceptance criteria before a repair starts. Missing criteria block evaluation. | Medium |
| Must | Reproduce baseline | Trusted evaluator records a genuine failing assertion against the source commit. If not reproduced, show that status and evidence. | High |
| Must | Two independent attempts | Two sanitized Sprites start from identical source and setup state, receive different repair approaches and produce real patches. Identical resulting patches are reported honestly. | High |
| Must | Independent verdict | Both patches face the same versioned external acceptance suite and existing regression tests. Changes to tests or evaluator controls cannot turn a failure into a pass. | High |
| Must | Compare evidence | Display failed/passed assertions, trace links, preview, changed files/lines, elapsed time and model/compute cost or explicitly labelled estimates. | Medium |
| Must | Bounded execution | Enforce configured wall-clock, model-token, tool-call and resource limits. Timeout, outage and cancellation remain visible outcomes. | Medium |
| Must | Approval before publication | Only the selected, evaluated commit can create a branch or PR after explicit approval. Display the exact diff and destination. | High |
| Must | Safe public demo | Public visitors use curated fixtures, with authentication and limited queue capacity for compute. Viewing evidence requires no arbitrary repository execution. | Medium |
| Stretch | Box release dossier | Export the approved diff summary and evidence bundle through Box when it improves the handoff. Verify connector permissions first. | Medium |
| Stretch | Voice bug intake | Deepgram transcription becomes an editable bug report. Approval and acceptance criteria remain visible text. | Medium |
| Defer | Broad ecosystem support | React Native device testing, arbitrary languages, production databases and unrestricted private repositories exceed the initial envelope. | High |
| Defer | Automatic merge/deployment | Publish a reviewable PR first. External releases add separate rollback and authorization problems. | High |

Use one bounded model configuration first. Two approaches mean different instructions or strategies, not necessarily different models. Spend additional budget only after measured failures show it helps. Do not promise either attempt succeeds or manufacture a losing candidate.

## Booking demonstration and business tests

Use a tiny booking application with one event, capacity one, two authenticated users and a documented real race in its original implementation. Keep all data synthetic. Freeze the following golden external tests before either repair. They specify behavior, not locks, transactions or any particular fix.

| Business requirement | Independent test and expected result |
|---|---|
| A seat can be booked | With capacity one, user A books successfully. Exactly one active booking exists and remaining capacity is zero. |
| Capacity cannot be oversold | Release A and B requests from a harness-owned barrier, with distinct request IDs and isolated identities. Record overlapping request intervals. Exactly one succeeds, the other reports unavailable, and only one active booking remains. |
| A repeated operation has one effect | Replay and overlap the same user/request key. Return the original result or a documented duplicate outcome, with one booking and one decrement. Reusing the key for different payloads produces a defined conflict. |
| Cancellation restores one seat | Cancel the active booking, then B can book. Repeat cancellation, including overlapping cancellation requests. Capacity is restored once and never exceeds one. |
| Counts remain valid | After every scenario, active bookings stay within capacity and remaining capacity equals capacity minus active bookings. No negative values or duplicate active booking for one user/event. |
| Users control their own bookings | B cannot cancel A’s booking. Rejection leaves state unchanged. |
| Repair preserves supported behavior | Existing valid regression tests and the frozen external suite pass without edits or skipped assertions. |

Run a declared number of trials against reset state, recording all results and seeds where applicable. Parallel Playwright workers alone do not prove overlapping booking requests. Confirm overlap using trusted harness timing and report a run without overlap as inconclusive. Repeated success exercises tested schedules, not every possible interleaving. If baseline reproduction needs additional instrumentation, document and validate it before accepting the demonstration. Never fabricate a failure or substitute prerecorded success for a live result. [Playwright parallelism](https://playwright.dev/docs/test-parallel)

Browser contexts model separate users. Traces support inspection of actions, DOM and network evidence. The authoritative verdict comes from externally executed assertions and persisted booking state, not the agent’s narration or an HTTP 200 alone. [Playwright isolation](https://playwright.dev/docs/browser-contexts), [trace viewer](https://playwright.dev/docs/trace-viewer)

Suggested order is requirements and failing fixture → sanitized baseline setup → two candidates → independent evaluator → evidence comparison → approved PR → public demo and submission. Reserve time for installation, failure handling and a rehearsal.

## Competition and submission context

The official event requires an agent running on Sprites with at least one connector, built during Hack-mas, and permits one entry. An account is required. The page describes no separate advance registration. Prepare public code, accessible demo, description, connector names and a social post tagging `@flydotio`, then complete the actual submission form. Deadline is January 1, 2027 before midnight PST, plan around 23:59 PST / January 2, 13:29 IST. Winners are scheduled January 4–7. Grand prize is $2,500 and Box lists $1,500. Prize stacking and detailed judging weights remain unresolved. A video is useful evidence, not a documented scoring advantage. [Official rules, checked December 26](https://fly.io/hackmas/)

Existing public work includes [Lane Watcher](https://github.com/aried-muse/lane-watcher), whose README describes GitHub bounty monitoring with heuristic scoring. Earlier parent research also observed [Samb Sprite Brief](https://github.com/ShisAngMoeBie/ShisAngMoeBie.github.io/tree/main/FlyHackmas), [Sweater Dalang](https://github.com/backburner036-prog/sweater-dalang) and [Auntie Acrylic](https://community.fly.io/t/auntie-acrylic-honest-thank-you-notes-for-terrible-presents-knitted-onto-a-sweater-hack-mas/29428). Those three URLs were inaccessible in this pass. This is a partial sample and author evidence, not an exhaustive competitor audit or verified execution. No defensible winning probability follows from it. The proposal must earn its distinction through reliable, inspectable repair evidence.
