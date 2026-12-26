# Proof

A personal AI release engineer. Reproduce a real booking bug, compare two AI-generated repairs, inspect independent tests and browser evidence, and approve an exact release before a pull request is created.

## Run

Use Node.js 24 or newer (verified on 26.12.1).

```sh
npm ci
npm exec playwright install chromium
npm run dev
```

Open http://127.0.0.1:3100. For production, run `npm run build` and `npm run start`. Production mutations require `PROOF_OWNER_TOKEN`; public visitors can inspect the synthetic evidence. Owner access in the sidebar accepts that token.

Local development permits owner actions through localhost when no token is configured. `.proof/` stores SQLite run history and actual artifacts. The delivered local installation includes genuine rehearsal evidence; it is excluded from public source and production packages.

## Model access is deferred

The user requested the build before supplying an existing OpenAI API key. No new key was created, collected or used. No Codex sign-in on Fly.io is required when the API adapter is selected.

| `PROOF_AGENT` | Configuration |
|---|---|
| `openai` | Private `OPENAI_API_KEY` and an available `PROOF_MODEL`. Uses Responses API strict structured output, bounded output, refusal/incomplete handling and `store:false`. |
| `codex` | Existing authenticated local Codex CLI. Used for genuine repair rehearsals through the laptop login. |
| `connector` | Full OpenAI-compatible chat URL in `PROOF_MODEL_URL`, `PROOF_MODEL`, optional coordinator-only `PROOF_MODEL_API_KEY`. |

Use ignored `.env.local` based on `.env.example` when ready. Never paste keys in chat, commit them, use `NEXT_PUBLIC_*` secrets, or send credentials to workers. `npm run doctor` checks readiness without printing secrets or making paid API requests.

## Workflow

1. Report a bug against the allowlisted owned booking fixture.
2. Approve fixed business criteria before execution.
3. Reproduce capacity, replay and identity bugs with real overlapping HTTP requests.
4. Generate two independent patches; only `booking.mjs` may change.
5. Apply each to a fresh evaluator and execute the same external acceptance suite.
6. Inspect five race trials, all business checks, actual two-browser interaction, screenshots, traces, diffs, durations and model-reported tokens.
7. Open the passed repair's preview. Switching repairs generates the corresponding actual preview.
8. Approve publication bound to patch, both baseline files, criteria, suite and destination. Create a PR without auto-merge.

Failed/timed-out candidates remain visible failures. The latest real rehearsal has one failed candidate and one that passed seven checks. There is no fixed repair fallback or fake production evidence.

## Architecture and scope

The dashboard and server routes use Next.js, React and TypeScript. SQLite stores runs and events. Playwright runs on the coordinator. Platform adapters create local fixture processes or actual Fly.io Sprites.

`src/core/store.ts` owns state; `orchestrator.ts` controls jobs; `evaluator.ts` owns external checks; `src/agent/repair.ts` requests patches; `src/platform/` owns execution; `publish.ts` binds approval and GitHub writes. The browser polls persisted state, so refresh does not discard a run.

React updates the interface. Server routes perform privileged work. SQLite provides durable state on one coordinator rather than adding Convex as a second backend. Run one coordinator process; do not scale replicas against this database.

The target fixture is a deliberately buggy Node.js/SQLite app with a browser UI; the management dashboard is Next.js. General repository imports, arbitrary dependencies, multi-file agent tools, Box export and recorded voice are outside this version. Scope is owned, reviewed fixtures. Local processes share the host OS; Node permission flags are not hostile-code isolation. Use separate Sprites for the hosted execution boundary. Passing checks covers tested scenarios, not every possible interleaving.

## Fly.io

Set `PROOF_BACKEND=sprites`. Authentication uses coordinator-only `SPRITE_TOKEN`/`SPRITES_TOKEN` or authenticated `flyctl`, with optional `FLYCTL_BIN` and `FLY_ORG`. API version is `2026-12-01`.

Workers run in `/home/sprite/proof-fixture`, receive no provider keys, and expose synthetic preview data. Actual create, exec, checkpoint, fork, service, URL and delete operations were verified. All seven repaired checks and browser capture succeeded on cloud workers.

The schedule is coordinator+A+B, then coordinator+A+clean evaluator. B is deleted before evaluation; evaluators are sequential. A is removed before preview creation. Previews expire after 15 minutes or before another repair. Restart recovery marks interrupted jobs inconclusive and reconciles recorded resources. Cancellation terminates commands, escalating to SIGKILL when necessary.

The Dockerfile builds a Linux standalone package with Chromium. Supply persistent `/data`, runtime secrets and `PROOF_ORIGIN` matching HTTPS. Docker image execution has not been verified locally; production standalone Node execution has.

## GitHub

Open **Connections → GitHub release connection → Check GitHub connection**. The app discovers the Fly.io OAuth connector and verifies the account with a real GitHub request. It displays Fly's authorization link if access is missing. Choose an existing owned fixture and verify it, or explicitly approve creation of a new private demo repository. The app will not overwrite an existing repository.

Local development can call the connector through the trusted Fly coordinator (`PROOF_GITHUB_MODE=remote`, `PROOF_COORDINATOR`, authenticated `flyctl`). Requests execute on that coordinator; GitHub OAuth credentials never enter the local app or a candidate. On the hosted coordinator use `PROOF_GITHUB_MODE=direct` to discover/call the gateway there. The selected repository is persisted in ignored runtime configuration. New runs freeze that destination in their release manifests.

Connect GitHub through Fly's connector dashboard, granting only the coordinator access. Configure `PROOF_GITHUB_GATEWAY`, `PROOF_GITHUB_REPO` and optional `PROOF_GITHUB_BASE` **before** creating a run. The target repository must contain exact original `booking.mjs` and `server.mjs` at its root.

Both source files are verified at the immutable target head SHA. Changed source, suite, criteria, patch, destination, branch movement and another candidate's publication are rejected. Repeating approval for the same release returns its existing PR. Actual GitHub OAuth and the user-approved live private-repository/PR rehearsal succeeded: https://github.com/gaurav1Nn/proof-booking-fixture/pull/1 . Remote bytes match the evaluated Candidate B patch; the PR changes only `booking.mjs` and remains unmerged. This fixture is separate from the main application’s public source publication.

## Verify

```sh
npm test
npm run typecheck
npm run build
npm run test:e2e
npm run doctor
```

Browser journeys use a separate database and no model. `npm run smoke` performs actual repair generation and consumes the configured provider's allowance. `scripts/cloud-smoke.ts` checks a previously generated repair on temporary cloud workers and deletes them afterward, using existing account credit.

See [verification](docs/VERIFICATION.md), [demonstration](docs/DEMO.md), [deployment](docs/DEPLOYMENT.md), and [submission draft](docs/SUBMISSION.md).
