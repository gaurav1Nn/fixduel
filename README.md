# Fixduel

**May the best fix win.**

Fixduel is a supervised AI release engineer built for the Fly.io Hack-mas entry. It turns a bug report into a reproduced failure, two independent candidate repairs, fixed external HTTP and browser evidence, and an approved GitHub pull request — never merging automatically and never publishing without owner approval.

**Start with the [72-second demo](demo/judges/local-repository-walkthrough.mp4)** or run the app and open the [interactive checkout replay](http://127.0.0.1:3100/demo). Two $10 items cost $30. Inspect the seven failures and see why two independent Codex strategies delivered the same patch.

[Phase 4](docs/PHASE-4.md) connects failed checks to editable repair drafts, adds owner usage and cost estimates, and supports opt-in repository checks on disposable Sprite workers. See the [submission kit](submission/README.md) for the pitch, evidence and remaining hosted checks.

[Phase 3](docs/PHASE-3.md) adds an owner-only **Inbox** with assignments, daily standups, project memory and opt-in monitoring. Dictate an editable report with **Assign work**. Open a verified repository repair and choose **Review release plan** for six readiness checks, affected modules and a rollback plan. Monitoring runs locally and uses no model calls.

[Phase 2](docs/PHASE-2.md) adds report-specific tests, an independent Codex QA planner, regression memory, GitHub issue intake, an interactive saved-run challenge, root cause analysis, local CI investigation and a project map. Select **Try the pricing challenge** on the home page to explore a saved run without a model call. For a new report, choose **Start a duel** and select an owned repository profile.

## Requirements

- Node.js `>= 24`
- Playwright Chromium browser (`npx playwright install chromium`)
- FFmpeg on `PATH` for the optional `demo:record-local` command. The app and automated test suite do not require it.

## Quick start

```bash
npm install
npm run typecheck
npm test
npm run dev
```

The dashboard runs at `http://127.0.0.1:3100`.

Build first, then run the Playwright dashboard suite. It starts an isolated production server on port 3317 with its own test database.

```bash
npm run build
npm run test:e2e
```

## Key scripts

- `npm run dev` — start the local workbench on `127.0.0.1:3100`
- `npm run build` — build the Next.js production bundle
- `npm run typecheck` — run `tsc --noEmit`
- `npm test` — run unit, integration, and golden meta tests (`node:test`)
- `npm run test:e2e` — run Playwright E2E specs in `tests/e2e`
- `npm run setup:booking-profile` — register an owned booking Git repository for dashboard repairs
- `npm run setup:pricing-profile` — add pricing/receipts while preserving existing registrations
- `npm run rehearse:local` — generate and independently verify a real local Codex pricing repair
- `npm run demo:record-local` — record the latest genuine saved repair without new inference
- `npm run demo:judges` — record the reviewed pricing repair alongside a fresh local monitor in a temporary database. Requires the original saved evidence and FFmpeg.
- `npm run verify:hosted -- --local http://127.0.0.1:3100` — verify the production server and public walkthrough on loopback

## Environment variables

Fixduel was first called Proof. The settings and the `.proof` data folder keep that name so existing setups still work.

| Variable | Purpose |
|---|---|
| `PROOF_OWNER_TOKEN` | Required in production for owner mutations and viewing private runs |
| `PROOF_BACKEND` | Booking demo backend. Choose `local` for development or `sprites`. Registered repositories have their own catalog setting. |
| `PROOF_AGENT` | `codex` (default) or `connector` |
| `SPRITE_TOKEN` / `SPRITES_TOKEN` | Fly.io Sprites API token (or authenticated `flyctl`) |
| `PROOF_GITHUB_GATEWAY` | GitHub API gateway URL for PR publication |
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

The final event cutoff is January 2, 2027, at 13:29 IST. [Official event](https://fly.io/hackmas/)
