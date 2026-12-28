# Repository dashboard implementation plan

The user authorized implementation of Phase 1 on December 27, 2026. Execution proceeds in the existing feature workspace so its uncommitted implementation remains available.

The goal is to create and review repairs for approved Git repositories through the dashboard, starting with a booking profile. Existing fixture runs remain compatible. Repository execution uses the existing owner-operated local engine and Codex provider. Generic Sprite execution belongs to a subsequent platform integration.

The server reads approved registrations from `PROOF_REPOSITORY_PROFILES`. Each registration provides a profile file, display name and fixed business criteria. The browser submits only the registration ID. Each run freezes configuration, source revision and suite identity before approval. No browser request can supply commands or filesystem paths.

- [x] Task 1. Add the approved profile catalog and immutable repository run records. Test unknown profiles, changed configuration, owner access and criteria approval.
- [x] Task 2. Connect the repository engine to durable run progress and cancellation. Test actual multiple-file repair, retries, fresh-copy verification, admission and preserved original source. Preserve the CLI API.
- [x] Task 3. Add repository intake and review views showing commit, protected paths, attempts, checks and exact diffs. Test desktop and mobile interactions.
- [x] Task 4. Bind repository publication to the verified files, source commit, configuration, suite and approval. Test changed source and destination, unverified output and immutable patch downloads.
- [x] Task 5. Add a booking registration setup command and operator documentation. Run the full automated suite, production build, typecheck and browser journeys. Record observed validation and limitations.

Business rules remain unchanged. Tests derive from the approved rules, and repair workers cannot edit checks. No deployment, remote writes, production database changes or automatic merge is part of development verification. A later approval in the application may publish a verified repair through the existing connector.

The existing 148 automated tests and 26 browser journeys form the regression baseline. Review focuses on configuration changes after approval, cancellation while progress is being saved, private paths in public responses, malformed repair output, and changing the publication destination after evaluation.

Validation completed on December 27, 2026. All 156 automated tests and 30 desktop/mobile browser journeys passed, with no skipped tests. Strict TypeScript checking, the production build and `git diff --check` passed. A production HTTP smoke test used the registered booking profile, persisted intake with approval required, and displayed two independently verified scripted repairs. Desktop and mobile screenshots were inspected for layout and overflow.

The final review identified an anonymous raw-patch download that could bypass display redaction. Repository patch downloads now require owner access, with a regression test covering exact owner bytes and denied visitor access. A keyboard regression introduced during intake work was corrected without changing the existing browser test.

No paid model calls, GitHub writes or deployments were performed during verification. Scripted proposals are explicitly labelled in saved evidence. Repository execution uses reviewed local code and the Codex CLI; generic Sprite isolation remains subsequent work. Operator setup and supported repository limitations are documented in `docs/REPOSITORY-DASHBOARD.md`.
