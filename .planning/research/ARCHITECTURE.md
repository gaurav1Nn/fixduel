# Architecture proposal

Personal AI release engineer · checked December 26, 2026 · ecosystem research only.

**Confidence MEDIUM.** Official documentation cross-checks and Context7 were classified MEDIUM by the GSD confidence command. Platform capabilities below are documented. Scheduling, security boundaries and schemas are recommendations, not tested implementations.

## Ownership and trust

Run the personal agent on one durable coordinator Sprite C. It serves the dashboard and supervises work independently of the user's laptop. Keep repository installation, scripts, builds and tests on other Sprites. Never execute repository code, load its Playwright config, or import its packages into C.

| Component | Owns | Boundary |
|---|---|---|
| Coordinator C | Auth, approved criteria, job ledger, quotas, model calls, platform token, GitHub publishing grant, authoritative evidence | Only trusted application code executes here |
| Repair A and B | Separate worktrees and candidate patches | No controller token, publishing grant, acceptance files or result-store writes |
| Disposable evaluator E | Clean baseline plus exactly one exported patch, app service and unchanged regression suite | Treat repository execution and its reports as untrusted |
| Acceptance driver on C | Fixed Playwright/API suite, traces, assertions and final verdict | Never imports candidate test code |
| Browser process | Visits candidate app | Separate restricted OS user, Chromium sandbox, no controller environment or readable secret files |

The coordinator calls the model API and gives each candidate a bounded tool interface targeting only its assigned Sprite. Model keys stay in C. Preinstalled coding-agent executables are an alternative runtime, not evidence that inference is included. Before implementation, verify the chosen provider's API, cost and cancellation behavior. Repository text and tool output are data, never authority to publish or revise criteria.

The browser's restriction is defense in depth, not another VM boundary. This MVP supports an owned, reviewed Next.js/TypeScript fixture and explicitly authorized small repositories. It does not certify hostile repositories or withstand a browser/kernel exploit. A root-writable evaluator can alter local tests, dependencies, databases and reports. Hash verification and fresh evaluation reduce contamination but do not make those files immutable.

## Three-Sprite default and paid alternative

Free permits **three total Sprites, including stopped ones**. Developer and higher remove that total cap. Free also limits creates to 10/minute, concurrent exec sessions to 32/Sprite, and keeps the latest 100 checkpoints/Sprite. Stopping a worker does not free a slot. [Official limits](https://docs.fly.io/sprites/sprites-2/overview)

1. Create C and baseline A. Obtain the pinned repository commit through C's read access, transfer source as data, install inside A, reset synthetic data, and reproduce the approved failure using C's external suite. Record existing regression failures separately. Sanitize A, then checkpoint its disk before either repair starts.
2. Fork B from that exact checkpoint, then repair A and B independently. Both candidates have the same commit, dependency lockfile and baseline data. No evaluator exists yet.
3. Stop repair activity, export both patches and changed-file manifests into C, calculate their digests there, and verify complete receipt. Delete B and confirm deletion before allocating E.
4. Keep A and its original checkpoint. Fork E from that checkpoint, apply only archived patch A, evaluate, archive evidence, then delete E. Repeat with a fresh E for patch B. A's current repaired filesystem is never the evaluator source.
5. Recreate the selected preview in the freed slot from baseline plus the evaluated patch. Delete A only after it is no longer needed. Do not depend on checkpoints surviving deletion of their source Sprite, which remains an implementation probe.

Four paid slots allow C+A+B+E, retaining both worker environments while evaluating sequentially. It reduces teardown and preserves debugging context, but adds plan/usage cost and still does not allow two evaluators concurrently. An external trusted coordinator is an alternative that frees a Sprite slot, with separate hosting costs or laptop dependence.

A checkpoint contains disk and service definitions, not process memory. Forks inherit source labels/config/network policy **at fork time**, plus the checkpoint's enabled automations. URL access starts private. Label-based grants may still match forks. Before checkpointing, remove credentials, credential helpers, hooks and unnecessary services/automations. Never fork C. Recheck source policy and labels immediately before every fork. [Fork semantics](https://docs.fly.io/sprites/concepts/checkpoints)

## Control and data flow

Use a small TypeScript platform adapter around the documented Sprites 2 HTTP API, with `Authorization` and `Sprites-Api-Version: 2026-12-01` supplied only by C. Old examples without the version header select the legacy API. [API overview](https://docs.fly.io/sprites/api/2026-12-01)

| Operation | Documented interface |
|---|---|
| Create/delete | `POST /v1/sprites`, `DELETE /v1/sprites/{name}` |
| Save baseline/fork | `POST /v1/sprites/{name}/checkpoint`, then `/fork` with checkpoint `id` and `new_sprite_name` |
| Bounded command | `POST /v1/sprites/{name}/exec`, preferably `argv`, explicit `timeout_ms`, output cap |
| App process | `PUT /v1/sprites/{name}/services/http`, declared port and process |
| Reconcile/cancel | List exec sessions, signal the recorded session, stop/delete owned resources |

These operations also have `fly sprites` equivalents in flyctl ≥0.5.34. The old standalone `sprite` CLI is unsuitable for Sprites 2. JavaScript SDK ≥0.3.0 supports core operations, but several filesystem methods and port-forward helpers fail on Sprites 2. Use exec/SCP for transfers and per-service URLs for app access. Treat fork SDK coverage as a spike, use the documented HTTP operation when uncertain. [Quickstart](https://docs.fly.io/sprites/quickstart), [SDK compatibility](https://docs.fly.io/sprites/sprites-2/sdks), [fork API](https://docs.fly.io/sprites/api/2026-12-01/checkpoints/fork-a-sprite-from-a-checkpoint)

HTTP exec defaults to 30 seconds and caps `timeout_ms` at 600000. Split installs/builds/tests into bounded stages. Run C's long orchestration loop as a supervised service, not an HTTP request. For larger repository jobs, validate supervised service execution with explicit completion records before support. Do not silently increase beyond the API maximum. [Exec API](https://docs.fly.io/sprites/api/2026-12-01/exec/run-a-command)

Persist command session IDs and output offsets. WebSocket commands can reconnect, but only within 30 seconds of disconnection before termination, with exited sessions retained for another 30 seconds. Connection loss is not success. On restart, reconcile actual resources and sessions before retrying mutations. [Session lifecycle](https://docs.fly.io/sprites/api/2026-12-01/websockets/open-an-exec-session), [session listing](https://docs.fly.io/sprites/api/2026-12-01/exec/list-exec-sessions)

Conceptual records in C's SQLite ledger include `Run` (repository, base SHA, approved criteria digest, stage, budget), `Candidate` (baseline checkpoint, patch digest, state), `Attempt` (resource IDs, command/session, deadline, exit), `Evaluation` (suite digest, observed assertions, pass/fail/inconclusive) and `Artifact` (digest, bytes, provenance, retention deadline). Append numbered events transactionally. Browser updates use application SSE with event IDs and replay from the ledger, not a direct platform-token stream.

Lifecycle is `draft → awaiting_criteria → baseline → repairing → evaluating → review → awaiting_publish_approval → published → cleaned`. Any active stage may become `failed`, `inconclusive` or `cancel_requested → cancelled`. Record each candidate separately. A partial failure never becomes an overall pass. Use one job lease, bounded retries, per-run resource ownership, explicit cancellation signals and cleanup retries. Cron on C can reconcile abandoned jobs, but platform automations are scheduled commands, not a durable workflow engine. [Signal API](https://docs.fly.io/sprites/api/2026-12-01/exec/signal-an-exec-session), [automations](https://docs.fly.io/sprites/sprites-2/automations)

## Acceptance and publication

Before repair, obtain user approval for behavior and freeze its suite digest outside workers. For booking, specify capacity, conflict semantics and persistence expectations. Test sequential duplicate booking and two independently authenticated clients racing for the same final place. Assert exactly one successful allocation and the approved conflict behavior, then verify persisted availability and refresh behavior. Use a fixed request barrier and repeated trials, not screenshots alone. Reset synthetic data per trial and candidate. Playwright supports independent browser contexts, API setup and post-condition checks. [Isolation](https://playwright.dev/docs/browser-contexts), [API testing](https://playwright.dev/docs/api-testing)

Re-run unchanged existing regressions in E with pinned baseline test files/config and trusted invocation. Reject patches that alter protected tests or test settings. Record build failure, infrastructure failure, timeout and baseline regression distinctly. External tests protect the verdict from repair-worker edits, but an adversarial app can recognize tests or fake local persistence. Stronger claims require a separately trusted fixture/backend and observability adapter, beyond this scoped MVP.

Use private service URLs for personal previews and a short-lived **service-only** token for the driver, never C's organization token in browser headers. Keep model/GitHub/platform grants on C. Connectors inject credentials outside a Sprite, but their usable privileges remain powerful. Match narrow names/labels and allow only needed repository paths/methods. Host-enforced egress defaults to unrestricted until rules are configured. [Service URLs](https://docs.fly.io/sprites/concepts/services), [scoped tokens](https://docs.fly.io/sprites/sprites-2/scoped-tokens), [connectors](https://docs.fly.io/sprites/sprites-2/connectors), [egress](https://docs.fly.io/sprites/sprites-2/egress-policies)

Public demos use an isolated synthetic fixture, authenticated owner controls and read-only replay for visitors. Never expose arbitrary repository execution, resource creation or publishing through public demo actions.

Store patches/traces in C outside candidate write access, validate paths/types/size, redact secrets and render logs as text. Hash bytes after receipt and bind evidence to baseline, suite and patch digests. Retain artifacts for a proposed seven days, expire previews earlier, and keep a compact audit manifest after cleanup. SQLite plus C's disk is adequate for one user, with an encrypted external backup as a later reliability improvement.

Publish only the exact reviewed digest after explicit approval. Use C's narrow GitHub grant to create tree/commit/branch and optionally a PR without running repository hooks. Recheck the repository head, refuse silent rebases, never auto-merge, and reconcile an interrupted publication before retrying. [GitHub tree/commit flow](https://docs.github.com/en/rest/git/trees)

Validate first with one synthetic booking bug, one baseline reproduction, one candidate and external evaluation. Then prove the three-slot recycle, cancellation/restart and artifact recovery before adding candidate comparison or publishing. Unverified probes include browser sandbox operation, model provider behavior, fixture persistence adapters, baseline integrity under allowed repositories and current account quotas.
