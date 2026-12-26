# Fixduel

**May the best fix win.**

A supervised AI release engineer: reproduce a bug, generate independent repairs, test each against unchanged acceptance checks, and require approval before publication.

Fixduel includes a booking workbench backed by local processes or Fly.io Sprites, and a repository CLI for protected multi-file repairs. Real model calls use an authenticated Codex CLI, the OpenAI Responses API, or a configured model connector.

Fixduel was previously named **Proof**. Existing `PROOF_*` variables, the `.proof` data directory, `proof_owner` cookie, worker identifiers and approved fixture repository remain compatible. Historical recordings and frozen evidence retain the earlier name. See [branding and compatibility](docs/BRANDING.md).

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

## What was actually demonstrated

The original booking fixture reproduced concurrency, replay and identity failures. Actual Fly create, exec, checkpoint, fork, service and cleanup operations were exercised. The approved GitHub connector rehearsal created an unmerged repair PR in a separate private fixture repository.

Fixduel was also tested on the owner's real [currencyconverter repository](https://github.com/gaurav1Nn/currencyconverter). Its original source passed 1/8 functional checks; a genuine two-file Codex proposal passed 8/8 and then passed again in a fresh copy. A second strategy was rejected after a malformed patch and reported-usage limit. The original repository was left unchanged. [Evidence and remaining limitations](docs/evidence/currencyconverter/README.md).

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

The generic repository workflow currently uses the owner CLI. Generic Sprites-hosted dashboard execution, mobile checks, production staging, incident intake and scheduling remain future stages. Clean Fanatics was not tested or changed. No hackathon form or social post was submitted automatically.

This source repository is private; reviewers need access from the owner. The `workspace-snapshot` branch preserves the parent folder's separate implementation and tests. `main` is the verified integration described here. Existing development commits retain their real timestamps; newly imported workspace commits reflect the import date.
