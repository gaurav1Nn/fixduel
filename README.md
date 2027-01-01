# Fixduel

**May the best fix win.**

**[Watch the demo — 5 min 32 sec, with audio](https://drive.google.com/file/d/1_zcMAD3pZNZW68-9hZmXYWKwxC9zUAtW/view?usp=sharing)** · **[Hack-mas post on X](https://x.com/GauravNilawar/status/2139052925251183035)**

Fixduel was originally called Proof. Existing configuration names and historical documentation retain that name.

The current demo is a recorded walkthrough. This `main` branch contains the earlier booking workbench and repository CLI. The [expanded dashboard, proactive checks and Codex/Claude repair options](https://github.com/gaurav1Nn/fixduel/tree/feature/claude-vs-codex) are on `feature/claude-vs-codex`; its README describes that version.

A supervised AI release engineer: reproduce a bug, generate independent repairs, test each against unchanged acceptance checks, and require approval before publication.

Fixduel includes a booking workbench backed by local processes or Fly.io Sprites, and a repository CLI for protected multi-file repairs. Real model calls use an authenticated Codex CLI, the OpenAI Responses API, or a configured model connector.

## Start here

- [Reviewer guide and commit map](docs/REVIEW-GUIDE.md)
- [Real personal-project repair evidence](docs/evidence/currencyconverter/README.md)
- [90-second recorded booking walkthrough](demo/proof-local-codex-rehearsal.mp4)
- [Repository profiles and repair CLI](docs/REPOSITORY-REPAIRS.md)
- [Architecture research](.planning/research/ARCHITECTURE.md)

## Run locally

Use Node.js 24 or newer; the verified build used Node.js 26.12.1.

```sh
npm ci
npx playwright install chromium
npm run dev
```

Open http://127.0.0.1:3100. The default local repair provider is Codex; authenticate with `codex login` if needed. API providers are optional. Copy `.env.example` to ignored `.env.local` for private configuration. No API key, owner token or provider credential is committed.

For production, use `npm run build` followed by `npm run start`. Configure `PROOF_OWNER_TOKEN` and `PROOF_ORIGIN`. The standalone package includes the required Playwright assets; Linux Docker execution and a public hosted coordinator remain separate deployment work.

## Verify without paid model calls

```sh
npm test
npm run typecheck
npm run build
PROOF_TEST_PORT=3317 npm run test:e2e
```

The verified source passed 65 unit/integration tests and 12 desktop/mobile browser journeys. Automated tests use controlled inputs and do not make model, Fly or GitHub writes.

To exercise the repository engine with three labelled scripted examples:

```sh
npm run demo:repository -- --mode scripted --case all --output .proof/repository-scripted
```

For actual model generation through the existing local Codex login:

```sh
npm run demo:repository -- --mode codex --case quantity-receipt --output .proof/repository-codex
```

Choose a new output directory for each run. Codex mode consumes account usage. Scripted proposals are labelled and are never substituted for failed model calls.

## Fly.io and GitHub connector status

The existing `proof-coordinator` Sprite has access to the **GitHub Sprites connector**. On January 1, 2027, Fly’s dashboard connector test returned **“OK — Authenticated as @gaurav1Nn.”** The coordinator’s web endpoint returned `service_unreachable` after sign-in; current hosted agent execution and a working public dashboard remain unverified.

The dashboard and repository CLI can run locally. Optional Fly.io Sprites provide disposable execution workers. GitHub requests can be relayed through the coordinator Sprite and its connector while the dashboard runs on a Mac. A successful connector test establishes working GitHub authentication, not a complete hosted repair run.

## What was actually demonstrated

The original booking fixture reproduced concurrency, replay and identity failures. Actual Fly create, exec, checkpoint, fork, service and cleanup operations were exercised. The approved GitHub connector rehearsal created an unmerged repair PR in a separate private fixture repository.

Proof was also tested on the owner's real [currencyconverter repository](https://github.com/gaurav1Nn/currencyconverter). Its original source passed 1/8 functional checks; a genuine two-file Codex proposal passed 8/8 and then passed again in a fresh copy. A second strategy was rejected after a malformed patch and reported-usage limit. The original repository was left unchanged. [Evidence and remaining limitations](docs/evidence/currencyconverter/README.md).

The recorded booking video replays saved genuine results; it does not claim new model calls occurred during recording.

## Design

| Area | Location | Responsibility |
|---|---|---|
| Workbench | `src/components/`, `src/app/` | Intake, owner approval, live progress, evidence and publication review |
| Durable state | `src/core/store.ts` | SQLite runs, events, approval and recovery |
| Booking execution | `src/core/orchestrator.ts`, `src/platform/` | Local/Sprites lifecycle and cleanup |
| Immutable checks | `src/core/evaluator.ts` | External HTTP/browser business checks |
| Publication | `src/core/github.ts`, `src/core/publish.ts` | Connector access and destination-bound approved PRs |
| Repository repairs | `src/repository/` | Pinned snapshots, protected paths, bounded attempts and independent verification |
| Tests | `tests/`, `e2e/` | Business regressions, failure boundaries and browser journeys |

The repository CLI permits only approved existing source files to change. Tests, configuration, migrations and credentials are protected. Each strategy starts from the same pinned Git commit, receives failure feedback for at most three attempts, and is verified again in another fresh copy. One verified candidate is sufficient; failed alternatives remain visible. Publication always requires a separate explicit approval.

## Scope and limits

Local execution is for owned reviewed code and is not hostile-code isolation. Use a separately credentialed Sprite/VM for untrusted repositories. Run a single SQLite coordinator. Tokens are accounted after calls report usage, so a call can overshoot its ceiling; missing usage is inconclusive. Passing checks covers those scenarios, not all possible behavior.

The generic repository workflow currently uses the owner CLI. Generic Sprites-hosted dashboard execution, mobile checks, production staging, incident intake and scheduling remain future stages. Clean Fanatics was not tested or changed. The owner has published the linked social post. The hackathon form was prepared for owner review and has not been confirmed submitted.

This source repository is public. The demo and social post are linked above; final competition submission has not been confirmed. The `workspace-snapshot` branch preserves the parent folder's separate implementation and tests. `main` is the verified integration described here. Existing development commits retain their real timestamps; newly imported workspace commits reflect the import date.
