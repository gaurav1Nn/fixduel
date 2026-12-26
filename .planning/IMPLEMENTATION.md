# Proof implementation plan

Approved execution on December 26, 2026. Implements PROJECT.md and research/ARCHITECTURE.md.

Goal is a complete supervised release engineer with genuine failure reproduction, two real repair candidates, fixed independent evaluation and reviewable publication.

The implementation uses a durable SQLite coordinator and a platform interface with an explicitly labelled local owned-fixture mode and a real Sprites REST backend. Model access supports a configured connector and the owner's authenticated Codex CLI. No fabricated repair or evidence is allowed. Missing cloud credentials must be visible and cannot silently become cloud execution.

The UI is a precision engineering workbench. White and cool grey surfaces, indigo primary actions, graphite text and green/red evidence states establish hierarchy. A live execution graph is the main visual element. Typography uses system sans with monospace only for code and technical values. Controls are left aligned. Accessible keyboard states and reduced motion are required.

## Tasks

- [x] Task 1. Domain and durable state. Create src/core/types.ts, policy.ts and store.ts. Test lifecycle transitions, criteria approval, busy-job rejection, cancellation and stale approval in tests/domain.test.ts. Run npm test before and after implementation.
- [x] Task 2. Real fixture and external evaluation. Create fixtures/booking/server.mjs and src/core/evaluator.ts. The baseline must genuinely oversell while all valid test expectations remain fixed. Verify capacity, repeat requests, cancellation and ownership in tests/booking.test.ts. Screenshot and trace artifacts must come from actual browser runs.
- [x] Task 3. Platform and repair adapters. Create src/platform/local.ts, sprites.ts, src/agent/repair.ts and src/core/orchestrator.ts. Verify exec errors inside HTTP200, fork names, cleanup ownership, patch paths, budget and model schema. Real provider failures remain failures. No API credentials enter candidate files.
- [x] Task 4. API and full dashboard. Create App Router routes and client workbench. Test authenticated mutations, request origin, size limits, artifact paths and publication approval. Views cover overview, criteria, runs, evidence, source diff and integration readiness.
- [x] Task 5. Complete workflow and delivery. Execute genuine baseline and candidate runs, typecheck, production build and Playwright browser journeys. Add docs, environment examples, deployment image and submission package. Obtain a fresh review and fix material findings. Copy the verified project to the user's dedicated folder.

Review focus includes forged evidence, source/policy changes after approval, arbitrary filesystem/URL input, run cancellation during child execution and network/model failure. Tests must cover each owning task.

The user authorized continued implementation, so no additional plan review pause is required. Local implementation and model execution continue while Fly login is pending. Deployment and publication are reported separately and never claimed complete without evidence.
