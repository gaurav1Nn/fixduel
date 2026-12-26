# Fixduel

**May the best fix win.**

Fixduel is a supervised AI release engineer built for the Fly.io Hack-mas entry. It turns a bug report into a reproduced failure, two independent candidate repairs, fixed external HTTP and browser evidence, and an approved GitHub pull request — never merging automatically and never publishing without owner approval.

## Requirements

- Node.js `>= 24`
- Playwright Chromium browser (`npx playwright install chromium`)

## Quick start

```bash
npm install
npm run typecheck
npm test
npm run dev
```

The dashboard runs at `http://127.0.0.1:3100`.

To run the Playwright dashboard E2E suite (in a second terminal while `npm run dev` is running, or with `PROOF_BASE_URL` pointing to your running server):

```bash
npm run test:e2e
```

## Key scripts

- `npm run dev` — start the local workbench on `127.0.0.1:3100`
- `npm run build` — build the Next.js production bundle
- `npm run typecheck` — run `tsc --noEmit`
- `npm test` — run unit, integration, and golden meta tests (`node:test`)
- `npm run test:e2e` — run Playwright E2E specs in `tests/e2e`

## Environment variables

Fixduel was first called Proof. The settings and the `.proof` data folder keep that name so existing setups still work.

| Variable | Purpose |
|---|---|
| `PROOF_OWNER_TOKEN` | Required in production for owner mutations and viewing private runs |
| `PROOF_BACKEND` | `local` (development only; blocked in production) or `sprites` |
| `PROOF_AGENT` | `codex` (default) or `connector` |
| `SPRITE_TOKEN` / `SPRITES_TOKEN` | Fly.io Sprites API token (or authenticated `flyctl`) |
| `PROOF_GITHUB_GATEWAY` | GitHub API gateway URL for PR publication |
| `PROOF_GITHUB_REPO` | Target `owner/repo` for approved PRs |
| `PROOF_GITHUB_BASE` | Base branch name (defaults to `main`) |
| `PROOF_DATA_DIR` | Directory for SQLite state and artifacts (defaults to `.proof`) |

## Test planning

- [Test plan](.planning/TEST-PLAN.md)
- [Test cases](.planning/TEST-CASES.md)
- [Research summary](.planning/research/SUMMARY.md)
- [Roadmap](.planning/ROADMAP.md)

The final event cutoff is January 2, 2027, at 13:29 IST. [Official event](https://fly.io/hackmas/)
