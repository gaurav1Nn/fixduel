<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Commit and publishing workflow

The owner requested small, meaningful commits and a reviewable hackathon history.

- Commit each completed logical change with its related tests and documentation. Avoid unrelated file bundles and cosmetic activity commits.
- Run the checks relevant to a code change before committing; keep valid business tests intact.
- Preserve existing history and real commit dates. Previously uncommitted work should be identified as an import made now.
- Keep `.env.local`, credentials, dependencies, databases and raw runtime data out of Git. Curated reviewer evidence belongs under `docs/evidence/`.
- The private source repository is `gaurav1Nn/proof-release-engineer`; `main` is the verified integration. The separate `workspace-snapshot` branch preserves the alternate parent implementation for later reconciliation.
- Push completed commits in logical increments when the owner has authorized publication. Never make the repository public or merge another implementation without the owner's instruction.
