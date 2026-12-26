# Repository Adapter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Generalize Proof's repair engine and validate it against synthetic repositories without testing Clean Fanatics.

**Architecture:** Keep the booking product compatible. Introduce a separate owner-operated repository CLI, a profile/snapshot boundary, and a bounded multi-file engine with independently frozen acceptance evidence.

**Tech Stack:** Existing TypeScript, Node, Git, Codex CLI, Next.js and Playwright; no new dependencies.

**Spec:** docs/superpowers/specs/2026-12-26-repository-adapter.md

## Global Constraints

- Use owned synthetic repositories only. Do not test or change Clean Fanatics.
- Keep credentials and acceptance suites outside candidate workspaces; local execution is not hostile-code isolation.
- At most three attempts per strategy. Never autonomously publish.
- Preserve existing valid tests and the separate dirty Proof working tree.

## Review Focus

- Forwarded IP rotation must never bypass the single-owner login throttle (Task 1).
- Slow run responses after selection changes must not replace the selected run (Task 1).
- Git path quoting, symlinks and excluded secrets must not bypass snapshot/patch protection (Task 2).
- Missing usage, suite changes, timeouts and startup failures must not become passing verdicts (Task 3).
- Scripted verification must be distinguishable from real model-generated success (Task 4).

### Task 1: Reliability

**Files:** src/core/login.ts, src/core/policy.ts, src/components/workbench.tsx, src/app/api/session/route.ts, tests/login.test.ts, e2e/workbench.spec.ts.

**Interfaces:** Produces shared login throttling and stale-response-safe run selection; existing route contracts stay intact.

- [ ] Write tests for rotating forwarded IPs, retry expiry, secret redaction and delayed run selection/evidence navigation.
- [ ] Run tests and observe the regressions fail.
- [ ] Add global login attempt limiter with Retry-After and deterministic expiry tests; gate async refresh by generation and selection, remove timeout-based navigation.
- [ ] Run npm test and browser tests after build; expect all checks pass.
- [ ] Commit reliability fixes.

### Task 2: Profiles and immutable workspaces

**Files:** src/repository/profile.ts, src/repository/workspace.ts, tests/repository-profile.test.ts, tests/helpers/repository.ts.

**Interfaces:** Produces loadProfile(path), snapshotRepository(profile, destination), applyDiff(workspace, profile, diff), safeCommandEnv(home). Snapshots pin a full commit SHA and hashes.

- [ ] Test protected path precedence, malformed profiles, symlinks, untracked/dirty files, env exclusion and rejected malicious diffs against real temporary Git repositories.
- [ ] Observe missing adapter failures.
- [ ] Implement validated profiles and file snapshots from Git blobs; apply text modifications to allowed tracked regular files only, using git apply --check before application.
- [ ] Run npm test; expect all pass and source worktree untouched.
- [ ] Commit boundary implementation.

### Task 3: Bounded repair engine

**Files:** src/repository/{engine,codex}.ts, tests/repository-engine.test.ts.

**Interfaces:** Consumes Task 2. Produces runRepository(profile, options) -> durable RepositoryRun; RepairAgent -> cumulative diff, summary, tokens, model. External suite receives candidate path as argv and returns JSON named checks.

- [ ] Test actual multi-file repairs and exact feedback, maximum attempts, independent candidates, failed baseline startup, tampered suite, token limits, cancellation and final clean-copy verification using real commands.
- [ ] Observe missing engine failures.
- [ ] Implement frozen suite, baseline classification, ordered checks, token/wall/diff limits, two independent repair strategies and fresh final evaluation.
- [ ] Add Codex read-only inspection and diff-schema adapter; validate missing/invalid usage as inconclusive.
- [ ] Run npm test and typecheck; expect all pass.
- [ ] Commit engine.

### Task 4: Reproducible delivery

**Files:** scripts/repository.ts, scripts/repository-demo.ts, fixtures/repository/*, docs/REPOSITORY-REPAIRS.md, package.json.

**Interfaces:** Consumes runRepository and Codex agent. CLI reports exit 0 for verified, 1 for no verified repair, 2 for invalid invocation. Demo supports explicitly labelled scripted or real Codex generation.

- [ ] Add CLI integration tests for three synthetic bugs, verdicts, persisted reports and labels.
- [ ] Observe failure without CLI.
- [ ] Implement CLI and documented examples; ensure no Clean Fanatics path is used.
- [ ] Run npm test, npm run typecheck, npm run build, npm run test:e2e and the synthetic demonstration.
- [ ] Commit delivery and obtain one fresh final branch review; fix important findings with regression tests.

## Completion

Deliver this branch and a reviewable artifact in the existing project without replacing its dirty working tree. Report what ran, what remains future work, and where the code lives. Do not claim production, Sprites generic execution or Clean Fanatics validation.
