# Verified Proof release

Saved December 26, 2026 in the requested `ai-release-engineer` project.

The main working directory acquired concurrent source/test changes after the initial copy. Those files were preserved. The verified implementation is saved here in two forms:

- Local Git branch `build/proof-verified`, commit `878a51d2cce4f2212296238a362e7980f0cafb23`.
- `proof-verified.tar.gz`, containing complete source, the runnable standalone production build, Git history and actual synthetic rehearsal evidence. SHA-256 `27eca0f95c7cd661d70f038e26e421ab7a67ea0ae6cf6db0009220cd961b32dc`.

Do not overwrite or switch away from the main directory's uncommitted concurrent work to inspect this release. Extract the archive into a separate sibling folder. For example:

```sh
tar -xzf /Users/gauravnilawar/Downloads/ai-release-engineer/proof-verified.tar.gz -C /Users/gauravnilawar/Downloads
cd /Users/gauravnilawar/Downloads/proof-verified
npm run start
```

Open http://127.0.0.1:3100. The production server can run from the packaged standalone dependencies without installing root development dependencies. To develop or run tests, run `npm ci` first. Existing local Chromium is required for new browser evaluations; install it with `npm exec playwright install chromium` when needed.

Verification: 22/22 automated tests; 4/4 desktop/mobile browser journeys; strict TypeScript and production build pass. The exported production package independently returned HTTP200 for health, run history and actual screenshot downloads. Actual screenshot, trace ZIP and patch downloads were checked. Real model-generated repairs were evaluated locally, and an actual repaired cloud worker passed all seven business checks. Temporary cloud workers were removed.

The user's OpenAI API key is intentionally deferred. No key was collected/created. The Responses adapter is implemented and offline-tested. GitHub OAuth, live approved PR publication, coordinator Linux browser validation, public deployment and event submission remain external setup steps. No paid upgrade, purchase, external repository, PR, public post or submission was made.

The release's README and `docs/VERIFICATION.md`, `DEMO.md`, `DEPLOYMENT.md`, and `SUBMISSION.md` explain scope and remaining steps. The implementation uses a Next.js workbench and a deliberately buggy Node/SQLite target fixture. Local mode is for owned development fixtures; separate Sprites provide the cloud execution boundary. This does not offer arbitrary repository execution or guarantee a prize.
