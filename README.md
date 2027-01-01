# Fixduel

**May the best fix win.**

**[Watch the demo — 5 min 32 sec, with audio](https://drive.google.com/file/d/1_zcMAD3pZNZW68-9hZmXYWKwxC9zUAtW/view?usp=sharing)** · **[Hack-mas post on X](https://x.com/GauravNilawar/status/2139052925251183035)** · **[Source code](https://github.com/gaurav1Nn/fixduel)**

The video is a recorded walkthrough. The GitHub Sprites connector was tested successfully on January 1, 2027. Current hosted agent execution still needs verification; the recording is not a live hosted app.

Fixduel is a supervised AI release engineer built for the Fly.io Hack-mas entry. It turns a bug report into a reproduced failure, two candidate repairs generated on separate working copies, fixed external HTTP and browser evidence, and an approved GitHub pull request — never merging automatically and never publishing without owner approval.

**[Proactive checks](docs/PROACTIVE.md)** bring confirmed PR regressions, coverage gaps and overnight investigations into the private Inbox. Choose a local pricing or booking project, then **Set schedule** to explore new scenarios in isolated Docker workers. A verified fix can trigger another check of already-open PRs. Each model repair still needs approval.

[Clean Fanatics app checks](docs/PROACTIVE.md#clean-fanatics-on-macos) test competing bookings on a disposable Convex backend, React Native checkout with simulated services and notification attachments in a Swift host test. Run `npm run verify:app` with the three app settings to test the full investigation in a temporary database.

For a shorter technical walkthrough, watch the [72-second recorded pricing repair](demo/judges/local-repository-walkthrough.mp4), or run the app and open the [local interactive checkout replay](http://127.0.0.1:3100/demo). Two $10 items cost $30. Inspect the seven failures and see why two independent Codex strategies delivered the same patch.

## How Fixduel works

Follow a scheduled check from the top, or start at **Manual report** if you already know the bug. The orange diamonds mark the two decisions you control. Starting a repair and opening a pull request require separate approvals.

[![Fixduel workflow from automated checks or a manual report through two independent repairs, verification and owner-approved publication](docs/fixduel-workflow.svg)](docs/fixduel-workflow.svg)

<details>
<summary><strong>View the detailed ASCII workflow</strong></summary>

### 1. Find and classify a problem

```text
Register a trusted project and pin the Git commit to test
  |
  +-- Observer (default) -----> Read existing evidence in the Inbox
  |
  +-- Enable an investigation
  |     |
  |     +-- Scheduled hour OR Investigate now (one daily allowance)
  |     |     |
  |     |     +-- Booking or pricing --> Two separate Docker workers
  |     |     |     Same commit, seed and business scenarios
  |     |     |
  |     |     +-- Clean Fanatics ------> Two fresh copies on macOS
  |     |           Convex ........ Two customers race for one slot
  |     |           React Native .. Payment flow and bill summary
  |     |           Swift ......... Notification images and delivery
  |     |
  |     +-- Compare both runs for each case
  |           +-- Both pass -----------> Passed
  |           +-- Same failure twice --> Confirmed failure
  |           +-- Missing or different results --> Inconclusive
  |
  +-- Enable PR reviews ------> Test base and proposed merge in Docker
  |     +-- Base passes, merge fails --> New regression
  |     +-- Both fail the same check --> Existing problem
  |     +-- Required evidence missing -> Incomplete review
  |
  +-- Enable Deja Bug --------> Check open PRs for saved bug patterns
  |
  +-- Enable monitoring ------> Replay tests on a new approved commit

                        Results reach the private Inbox
                                      |
           +--------------------------+-----------------------+
           v                                                  v
   App and PR findings                            Eligible failure
   Review the evidence                            Draft a repair below
```

### 2. Reproduce the failure and compare fixes

```text
Confirmed booking or pricing failure --> Repair engineer
                                          -> Prepare assignment ---+
Failed monitor replay -----------------> Draft repair -------------+
Report, dictation or GitHub issue -----> Assign work --------------+
                                                                   |
                       +-------------------------------------------+
                       v
              Private assignment
                       |
              [Owner] Approve and start
                       |
              Test the original commit
                       |
              Bug reproduced? ---- no ----> Stop and keep evidence
                       |
                      yes
                       |
          +------------+------------------+
          v                               v
   Fix A on its own copy          Fix B on its own copy
   Minimal correction             Enforce the business rule
          |                               |
          +------------+------------------+
                       v
              Check each patch independently
              1. Enforce allowed files and limits
              2. Run typecheck, unit tests and build
              3. Run the approved business checks
              4. Reapply to a clean copy and repeat the checks
                       |
              Any verified patch? --- no --> Hold the release
                       |
                      yes
                       |
                       +--> Save eligible regression cases
                       |    for future revisions and PR checks
                       v
              Review evidence and select a verified patch
                       |
          +------------+------------------+
          v                               v
   Download the patch              [Owner] Approve the exact patch,
                                   GitHub repository and base branch
                                          |
                                          v
                                   Open a pull request
                                   Merge and deploy manually
```

</details>

**Example from Clean Fanatics.** Two customers see the same available slot. Fixduel checks that Convex stores exactly one reservation and rejects the other request. If both customers win in both runs, the Inbox flags a confirmed failure. If the runs disagree, the result is inconclusive. This app registration stops at the report.

## Where it runs

| Component | Execution location |
|---|---|
| Dashboard and SQLite state | Local coordinator by default; public hosting is not currently verified |
| Candidate generation | Codex or Claude runs from the coordinator and calls the selected model provider |
| Registered repository checks | Local by default; opt-in disposable Fly.io Sprite workers |
| PR reviews and nightly booking/pricing investigations | Docker workers on the coordinator's host |
| Optional Convex, React Native and Swift checks | Trusted macOS checkout with disposable local backend and simulated services |
| GitHub integration | Fly.io GitHub Sprites connector, with access granted to the coordinator |

The existing `proof-coordinator` Sprite and its GitHub connector were inspected on January 1, 2027. Fly's connector test returned **“OK — Authenticated as @gaurav1Nn.”** Its web endpoint returned `service_unreachable` after sign-in, so a working hosted dashboard or full current Sprite repair run is not established by that test. See [Sprite worker setup and hosted validation](docs/PHASE-4.md#rehearsal-and-hosted-validation).

## Project features

[Phase 4](docs/PHASE-4.md) connects failed checks to editable repair drafts, adds owner usage and cost estimates, and supports opt-in repository checks on disposable Sprite workers. See the [submission kit](submission/README.md) for the pitch, evidence and remaining hosted checks.

[Phase 3](docs/PHASE-3.md) adds an owner-only **Inbox** with assignments, daily standups, project memory and opt-in monitoring. Dictate an editable report with **Assign work**. Open a verified repository repair and choose **Review release plan** for six readiness checks, affected modules and a rollback plan. Monitoring runs locally and uses no model calls.

[Phase 2](docs/PHASE-2.md) adds report-specific tests, an independent Codex QA planner, regression memory, GitHub issue intake, an interactive saved-run challenge, root cause analysis, local CI investigation and a project map. Select **Try the pricing challenge** on the home page to explore a saved run without a model call. For a new report, choose **Start a duel** and select an owned repository profile.

**Déjà Bug** turns each verified pricing or booking fix into a saved bug pattern. Open it to check a local branch or a GitHub pull request for the same mistake before merging. A repeated bug is reported as proven only when its saved test fails with the change and passes without it. Similar code gets a quieter note. Code from forks is compared but never run, and a GitHub comment is posted only when the owner chooses. Turn on **Automatic pull request checks** to check each new or updated pull request within about a minute while Fixduel is running; warnings appear in the Inbox.

**PR reviews** adds an owner skill library, versioned policies, automatic PR discovery and a durable execution queue. It tests the baseline and proposed merge in separate Docker workers with the same frozen checks, fixtures and seed. Inspect regressions, mutations, command output and stale evidence before making a merge decision. Required audits that have not run keep the score unavailable. See [isolated PR execution](docs/PR-EXECUTION.md) and [Phase 5](docs/PHASE-5.md).

## Requirements

- Node.js `>= 24`
- Git for registered repository snapshots
- Playwright Chromium browser (`npx playwright install chromium`)
- Docker for the optional isolated PR reviews and nightly booking/pricing checks
- An authenticated Codex CLI (`codex login`) or Claude Code (`claude auth login`) for real model-generated repairs; saved replays do not need model access
- FFmpeg on `PATH` for the optional `demo:record-local` command. The app and automated test suite do not require it.

## Quick start

```bash
npm ci
npx playwright install chromium
npm run typecheck
npm test
npm run dev
```

The dashboard runs at `http://127.0.0.1:3100`. Open `/demo` for the saved checkout replay. Register an owned booking or pricing repository before starting a new repository duel; see the [registration guide](docs/REPOSITORY-DASHBOARD.md). Starting a real repair consumes model account usage.

Build first, then run the Playwright dashboard suite. It starts an isolated production server on port 3317 with a fresh test database for each invocation under `.proof-browser-tests`.

```bash
npm run build
npm run test:e2e
```

## Key scripts

- `npm run dev` — start the local workbench on `127.0.0.1:3100`
- `npm run build` — build the Next.js production bundle
- `npm run start` — run the production bundle after building
- `npm run doctor` — check local prerequisites and configuration
- `npm run typecheck` — run `tsc --noEmit`
- `npm test` — run unit, integration, and golden meta tests (`node:test`)
- `npm run test:e2e` — run Playwright E2E specs in `tests/e2e`
- `npm run setup:booking-profile` — register an owned booking Git repository for dashboard repairs
- `npm run setup:pricing-profile` — add pricing/receipts while preserving existing registrations
- `npm run rehearse:local` — generate and independently verify a real local Codex pricing repair
- `npm run demo:record-local` — record the latest genuine saved repair without new inference
- `npm run demo:judges` — record the reviewed pricing repair alongside a fresh local monitor in a temporary database. Requires the original saved evidence and FFmpeg.
- `npm run verify:investigations` — exercise the configured local Docker investigation workers
- `npm run verify:app` — verify the optional macOS app checks in a temporary database
- `npm run verify:hosted -- --local http://127.0.0.1:3100` — verify the production server and public walkthrough on loopback

## Environment variables

Fixduel was first called Proof. Existing `PROOF_*` variables, the `.proof` data directory, `proof_owner` cookie, worker identifiers and approved fixture repository remain compatible. Historical recordings and frozen evidence retain the earlier name. See [branding and compatibility](docs/BRANDING.md).

| Variable | Purpose |
|---|---|
| `PROOF_OWNER_TOKEN` | Required in production for owner mutations and viewing private runs |
| `PROOF_BACKEND` | Booking demo backend. Choose `local` for development or `sprites`. Registered repositories have their own catalog setting. |
| `PROOF_AGENT` | Booking demo model. Choose `codex` (default), `openai` or `connector`. Repository duels choose Codex, Claude or both in the **New duel** form. |
| `ANTHROPIC_API_KEY` | Optional. Lets Claude write repository fixes with an API key. Without it, Claude uses the account from `claude auth login`. |
| `PROOF_CLAUDE_MODEL` | Optional Claude model name or alias, such as `opus` or `sonnet`. Claude Code picks its default when unset. |
| `SPRITE_TOKEN` / `SPRITES_TOKEN` | Fly.io Sprites API token (or authenticated `flyctl`) |
| `PROOF_GITHUB_GATEWAY` | Fly GitHub connector gateway URL for issue intake and approved PR publication |
| `PROOF_GITHUB_MODE` | `remote` uses a coordinator Sprite for gateway requests; `direct` calls the gateway from inside that Sprite |
| `PROOF_COORDINATOR` / `FLY_ORG` | Coordinator Sprite name and Fly organization for connector discovery and remote requests |
| `PROOF_GITHUB_REPO` | Target `owner/repo` for approved PRs |
| `PROOF_GITHUB_BASE` | Base branch name (defaults to `main`) |
| `PROOF_DATA_DIR` | Directory for SQLite state and artifacts (defaults to `.proof`) |
| `PROOF_ORIGIN` | Public application origin, including protocol and port, used to validate owner actions behind proxies |
| `PROOF_TRUST_PROXY` | Set to `fly` or `forwarded` only when that proxy is always in front of the app. Failed sign-ins are then limited per client address. When unset, all callers share one limit of five wrong tokens a minute, so strangers on a public site could briefly block your access. |
| `PROOF_REPOSITORY_PROFILES` | Server-controlled catalog of approved repository profiles. Set `execution` on each catalog entry to `local` (default) or `sprites`. |

## Test planning

- [Test plan](.planning/TEST-PLAN.md)
- [Test cases](.planning/TEST-CASES.md)
- [Research summary](.planning/research/SUMMARY.md)
- [Roadmap](.planning/ROADMAP.md)
- [Code fixes and verification](FIXES.md)
- [Repository dashboard setup and scope](docs/REPOSITORY-DASHBOARD.md)
- [Local improvements, genuine rehearsal and evidence report](docs/LOCAL-IMPROVEMENTS-DELIVERY.md)
- [Continued recovery, cancellation and recording fixes](docs/LOCAL-RELIABILITY-FIXES.md)
- [Phase 2 walkthrough, verification and current limits](docs/PHASE-2.md)
- [Phase 3 demo, monitoring setup and release review](docs/PHASE-3.md)
- [Phase 4 demo, usage, cloud workers and hosted checks](docs/PHASE-4.md)
- [PR reviews and skill policies](docs/PHASE-5.md)
- [Docker PR execution](docs/PR-EXECUTION.md)
- [Proactive investigations and macOS app checks](docs/PROACTIVE.md)

The [Hack-mas event](https://fly.io/hackmas/) closes at 11:59 PM Pacific on January 1, 2027 (January 2 at 13:29 IST). The public source and social post are available above; final submission has not been confirmed. See the [submission kit](submission/README.md) for recorded evidence and outstanding validation.
