# Phase 4 · From a failed check to an owner decision

## Try the app

Run `npm ci` and `npm run dev` with Node 24 or later. Open the [judge walkthrough](http://127.0.0.1:3100/demo). The public page reads a small reviewed extract bundled with the UI. It needs no credentials, model access or run database. Compare the two checkout errors, filter the eight results and inspect the exact shared patch. See the [submission kit](../submission/README.md) for the recording and pitch.

In an owner session, open **Inbox** and select an approved local repository. See [Phase 3](PHASE-3.md) for the monitoring setup. When the original checks fail, select **Draft repair** on the assignment or its detail page. Review the measured failures, remove sensitive details and edit the title. **Continue to the rules** creates a private assignment linked to the failed check. Execution waits for separate approval. No model runs when opening or saving this draft.

The browser only sends the original run ID, registered profile ID and edited report fields. The server checks the original evidence, commit, suite and configuration again when saving. It preserves saved regression cases and refuses a stale draft. If the source changes, check the approved replacement commit before requesting another repair.

## Usage

The owner-only **Usage** view aggregates recorded work across the run history. Filter by project or open any assignment. The coordinator counts QA once within the repository repair total. Monitoring and replays use zero model tokens. Synthetic repair proposals are excluded from real model totals. The dashboard distinguishes incomplete counts from measured zeros. For the booking demo it adds measured steps, which can overlap. Repository runs report elapsed time.

Enter a blended USD rate per million tokens to estimate the token equivalent of recorded usage. The browser multiplies the token count by the rate and divides by one million. No rate is assumed or saved. This estimate excludes hosting, storage, subscription fees and billing adjustments. It is not a provider invoice.

## Repository checks on Sprites

The existing booking demonstration uses `PROOF_BACKEND`. The dashboard's registered repositories have a separate per-entry choice in the server-controlled catalog. Omitting `execution` keeps the existing local behavior. A cloud registration looks like this.

```json
[
  {
    "name": "Owned pricing and receipts",
    "profile": "./profile.json",
    "criteria": ["Charge the correct quantity.", "Display the charged amount."],
    "execution": "sprites"
  }
]
```

Use the existing [profile format](REPOSITORY-DASHBOARD.md) and retain the real approved criteria. The example assumes the profile is next to the catalog. A backend change invalidates existing approvals. Automatic monitoring pauses on a switch to Sprites. A cloud check requires a separate owner start and may use billable capacity. Leave the local catalog unchanged for a cost-free replay.

The coordinator needs a supported Sprite API credential or authenticated Fly CLI, Git and an approved checkout. Codex proposal generation remains on the coordinator. The model sees a clean working copy and advisory notes. The coordinator applies allowed patches and verifies their digests. It sends bounded snapshots and frozen checks to fresh workers. Worker commands receive no coordinator environment, model login, project notes, Git history or connector credentials. Excluded files include .env files and credential files. Review all committed source, registered commands and suite contents before opting in. Only use trusted code. File filtering and integrity checks cannot make malicious code safe.

The original, each candidate attempt and each independent repeat use separate disposable workers, one at a time. A first-attempt success for both strategies uses five workers sequentially. CI investigation also uses a separate worker for original project commands. The coordinator validates check identities and results. A transport failure or changed file stops verification. A deletion failure leaves a pending resource in SQLite. The next approved cloud run retries cleanup of recorded repository workers before provisioning.

Worker images must provide Node and every registered tool on PATH. The owned pricing profile needs TypeScript (`tsc`). The booking profile also needs Node type definitions under the global npm root. The adapter translates the generated Node and TypeScript paths, requires portable commands otherwise, and installs no packages. Uploads are limited to 2 MB compressed. The local CLI and the public replay retain their existing workflows.

## Rehearsal and hosted validation

1. Run `npm run build`, `npm run typecheck`, `npm test`, `npm run test:e2e` and `npm run doctor`. Use separate steps for building and type checking. The worker protocol tests replace provisioning with fresh temporary directories. They execute the real worker runner, including TypeScript, the pricing suite, cancellation, outage and cleanup cases.
2. For a private loopback rehearsal, run `npm run start` with an isolated data directory and production owner access configured. In another shell run `npm run verify:hosted -- --local http://127.0.0.1:3100`. This checks the health route, anonymous access denials, and the read-only demo at desktop and mobile sizes.
3. For a separately authorized hosted check, the coordinator must run on a Sprite with its own persistent data directory, `PROOF_OWNER_TOKEN`, `PROOF_ORIGIN`, a connected GitHub gateway and `PROOF_GITHUB_MODE=direct`. Set the matching owner token privately in the verification shell. Run `npm run verify:hosted -- https://your-trusted-host.example` with the exact trusted origin. The verifier sends a bearer token to that origin only. It rejects redirects. The owner endpoint checks the runtime socket and reads the GitHub account through the gateway, returning only booleans. This does not start a paid worker or exercise publication.
4. Live worker validation is separate. Only after authorizing resource usage, approve an owned cloud profile and review its baseline, candidate checks, independent repeats and cleanup. The local rehearsal cannot establish live cloud or connector readiness.
