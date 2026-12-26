# Build ledger

Plan is .planning/IMPLEMENTATION.md.

Started December 26, 2026 on build/proof-hackmas in an isolated temporary working repository. The current workspace permits writes in /private/tmp. Verified delivery files will be copied into the approved ai-release-engineer folder using an approved filesystem operation.

The user approved implementation and end-to-end completion. No repeat approval is needed for source edits or routine testing.

Ruling — Node 26.12.1 is installed and supported by the selected stack, so use it locally while retaining a Node24 floor. Installing another runtime adds no necessary capability.

Ruling — live Fly credentials are absent, but Codex CLI is authenticated through ChatGPT. Build genuine local owned-fixture execution and a separate Sprites adapter. Clearly disclose the active backend and require actual Fly access before claiming hackathon deployment.

Task 1 complete — durable state and approval/policy tests pass. Task 2 complete — real baseline reproduces three failures; model-generated repair passed seven independent business checks. Task 3 complete — actual Sprites lifecycle and cloud repair passed, temporary workers deleted. Task 4 complete — production workbench/API and four desktop/mobile journeys pass. Task 5 verification/package complete; external key setup, GitHub OAuth, publication and submission are deferred.

Decision — use a small Node.js/SQLite target fixture with browser UI, while retaining Next.js for the coordinator dashboard. This keeps the concurrency bug and clean evaluation fast and legible. Arbitrary repositories are outside the approved first scope.

Decision — the user explicitly deferred supplying the existing OpenAI API key until the build is complete. Implement and offline-test the Responses adapter now; do not collect/create a key or invoke paid API calls. Use the already authenticated local Codex account for genuine rehearsals.

Decision — Box and recorded voice stay deferred because no relevant connector is available and core evidence/publication correctness takes priority. Remove any misleading connection-ready indicators. Downloadable reports, patches and browser artifacts work.

Final review fixes — queue pagination bypass, interrupted-state recovery, process-group termination, partial Sprite cleanup, preview expiry/cleanup, infrastructure-vs-bug classification, complete immutable publication baseline, manifest/destination binding and wrong-candidate publication. Regression suite: 22/22; browser suite: 4/4. Reviewer minor about replay booking IDs was fixed too; no deferred review minors.

Verification — real model run 1: one pass/one timeout. Real run 2: one failed patch/one pass. Actual cloud baseline failed three checks and repaired source passed seven. Standalone production build and doctor pass. No external repository, PR, public demo, social post or competition submission was created.

Cost/cleanup — used existing trial resources; no purchase or plan upgrade. Last platform inventory contained only the private suspended coordinator. Exact final billing was not independently reconciled.
