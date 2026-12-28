# Proposed implementation roadmap

The current dashboard releases are documented in [Phase 4](../docs/PHASE-4.md), [Phase 3](../docs/PHASE-3.md) and [Phase 2](../docs/PHASE-2.md). The [submission kit](../submission/README.md) tracks the remaining event steps. The phase numbers below belong to the original event proposal.

Historical original proposal. Its approval/status text below describes December 26 and is superseded by `.planning/STATE.md`. The core product, repository-dashboard Phase 1 and six local improvements have since been implemented. See `docs/LOCAL-IMPROVEMENTS-DELIVERY.md` for current delivery and remaining work.

Prepared December 26, 2026. All phases are pending implementation approval. Dates are planning estimates, not commitments. The final event cutoff is January 2, 2027, at 13:29 IST. Aim to have the submission package ready on January 1.

## Phase 1 — Prove the platform and evaluation boundary

Suggested window is December 26–27.

Inspect the existing account's actual plan, balance, version, limits and available connectors. Select and verify model access without assuming a chat subscription includes API credit. Verify supported create, command, checkpoint, fork, service and delete operations through a small adapter. Use a sanitized owned fixture, and keep the trusted coordinator separate from repository execution.

The first complete slice accepts a fixed fixture, boots its app in a separate Sprite and runs a trusted browser check from the coordinator. Record real results in SQLite and expose them in a basic dashboard. Prove the browser sandbox works under a restricted user and cannot read coordinator secrets. If this boundary fails, revise the design before allowing repository execution.

Done means the actual account supports the lifecycle, a clean fork reaches readiness, browser evidence is retrievable, resource deletion frees a slot, and observed costs are recorded. SDK pinning, current API compatibility and safe timeouts must be resolved here.

## Phase 2 — Deliver one verified repair

Suggested window is December 27–28.

Confirm the booking fixture's expected behavior. Freeze an externally held acceptance suite before a repair. Reproduce the bug with genuine overlapping requests and inspect both responses and resulting state. Record pre-existing regression failures separately. Use one bounded repair attempt, export its patch and apply it to a fresh evaluator from the original clean baseline.

Done means the same acceptance suite fails the baseline and passes the candidate alongside unchanged valid regressions. Show failure, timeout, unreproduced and inconclusive states accurately. Store source SHA, suite digest, patch digest, trace and test results. A check that succeeds only after weakening expectations is a failed repair.

## Phase 3 — Add two candidate repairs and recovery

Suggested window is December 28–29.

Run two approaches from one baseline checkpoint. Keep the coordinator plus two candidate Sprites within the three-total Free limit. Export both patches before deleting candidate B. Create a clean evaluator from candidate A's retained original baseline checkpoint, evaluate each patch sequentially in a fresh environment, then prepare the selected preview. Never fork the credentialed coordinator.

Done means two genuine candidates are compared with identical acceptance checks and reset fixture state. Cancellation, restart, partial failure, duplicate requests and cleanup have business-level tests. Neither candidate passing and identical resulting patches are valid visible outcomes. One active job and bounded calls, output, retries and duration keep costs controllable.

## Phase 4 — Add review, publication and public demonstration

Suggested window is December 29–30.

Show before/after evidence, tests, diffs, durations, usage and clearly labelled cost estimates. Bind approval to source, selected patch and destination. Publish a branch or pull request through the coordinator's GitHub connector only after approval. Reject stale approvals and avoid duplicate writes after interrupted publication.

Done means a reviewed patch can be published with traceable evidence and no automatic merge. Public visitors can inspect a synthetic run without gaining arbitrary repository execution, unlimited job creation or publishing privileges. Owner authentication and job limits apply to active controls. Add a Box evidence export or editable recorded voice input only if the core flow is reliable and the relevant connector is available.

## Phase 5 — Rehearse and submit

Suggested window is December 31–January 1.

Rehearse an actual end-to-end run against the deliberately buggy owned fixture. Prepare a clearly labelled recording from a genuine run for platform outages. Preserve live failure visibility. Finalize public code, an accessible demo, a short description, the connector list and a draft social post. Recheck current partner briefs, eligibility and submission fields.

Done means the submission package is reviewable and complete. External publication and the competition form are submitted only when the user authorizes them. Retain the acknowledgement and preserve evidence through judging. Remove unnecessary workers and previews according to the agreed retention policy.

## Decisions to confirm before implementation

The recommended defaults are a Next.js/TypeScript web interface, SQLite on a trusted coordinator, a scoped booking fixture, three-Sprite sequential evaluation and one selected model configuration. Four paid slots are an alternative that reduces recycling. The user's actual model access, account allowance and acceptable spending still need verification. No paid upgrade is assumed.

The main go/no-go conditions are reliable baseline reproduction, an independent acceptance driver, clean fork permissions, browser isolation and measurable bounded runtime. If they fail, reduce scope or choose an explicitly approved hosting alternative. Never move untrusted app execution into the credentialed coordinator simply to fit a resource limit.
