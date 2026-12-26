# Repository repairs in Fixduel

This slice adds a local owner-operated repository CLI while preserving the booking workbench and its GitHub fixture flow. Clean Fanatics was excluded from testing at the owner's request. All examples below create owned synthetic source repositories and make no external writes.

## Try the complete integration

From the Fixduel project root, after `npm ci`:

```sh
npm run demo:repository -- --mode scripted --case all --output .proof/repository-scripted
```

Choose a new output directory each time. Existing directories are never overwritten. This creates three deliberately buggy synthetic Git repositories: quantity/receipt, rounding, and zero quantity. Each has eight external acceptance scenarios, an actual TypeScript check over JavaScript, unit tests and a build. Both candidate strategies must pass in their own workspace and again in a fresh copy. Scripted mode uses fixed patches to test the engine; it is labelled **Scripted integration test** in every review. Its token figures are synthetic test data, not model usage.

For real model generation with your existing local Codex login:

```sh
codex login status
npm run demo:repository -- --mode codex --case quantity-receipt --output .proof/repository-codex
```

The launcher removes API keys from the Codex process environment and uses the installed authenticated CLI. It does not ask for an OpenAI API key. Codex account limits still apply. There is no automatic fallback to a scripted patch. A failed model call stays inconclusive.

Each case contains `profile.json`, the unchanged synthetic `source/`, and `run/` with:

- `review.md`: before/after check matrix, summaries, changed files, risk flags, usage and verdict.
- `report.json`: attempts, command output, immutable hashes and final verification results.
- `candidate-a.patch` / `candidate-b.patch`: only candidates that independently verified.
- `suite/`: the exact external acceptance code used for this run.

Transient repair workspaces and Codex response control files are removed. Evidence stays local and is not exposed through the public booking API. No PR is created.

## Use a profile

The JSON produced by the demo is a complete executable example. A profile has `version: 1`, an id, a local Git root and **full immutable commit SHA**, allowed/protected globs, exactly three argv commands named `typecheck`, `unit`, `build`, an external acceptance directory/entry, and budgets.

```sh
npm run repair:repo -- --profile /absolute/path/profile.json --report "Describe expected and observed behavior" --output /absolute/path/new-run-directory
```

Commands use argv arrays, not interpolated shell text. The profile is trusted owner configuration, not an upload API. An install phase and networked dependencies are not automated in this slice. Supply commands that work on the snapshot; the synthetic example uses Fixduel's installed compiler. Repositories must currently be UTF-8 text, at most 2,000 files and within the profile's snapshot byte limit. Tracked symlinks/submodules are rejected. Only modifications to existing regular files are accepted; additions, deletions, renames, binary and mode changes are rejected.

Protected globs always win over allowed globs. Tests, spec files, GitHub workflows, lockfiles, package manifests, configuration and migration directories are protected by default. Add domain-specific sensitive paths to `protectedPaths`. Environment files, common credential files and dependency directories are omitted from snapshots. Untracked files (including ignored files) and local edits never enter the pinned source. Tracked files are intentional inputs, even when an ignore pattern matches them.

## Acceptance contract

Keep this directory outside the source repository. Its physical path, including symlink resolution, must be outside the source repository. Its entry is a Node program invoked as:

```text
node /frozen-suite/entry.mjs /fresh-candidate-directory
```

Write exactly one JSON result to stdout and exit zero when the harness completed, even if a business assertion failed:

```json
{"checks":[{"id":"quantity-two","name":"Two $10 items cost $20","passed":false,"detail":"Expected 20, observed 30"}]}
```

A nonzero exit, malformed JSON, missing/duplicate check ids, timeout, or changed check identities is **inconclusive**, not bug reproduction. Check ids must match between baseline and all candidates. Both the original and frozen suite contents are hashed before/after evaluation. The final verdict binds the profile, committed source snapshot, suite and exact exported patch. A command that changes evaluated tracked source or protected files invalidates verification.

## What the loop does

1. Snapshot the pinned Git tree; run the frozen external suite to confirm a business failure.
2. Ask candidate A and B independently for a cumulative multi-file unified diff against that baseline.
3. Validate paths and limits; run typecheck, unit, build, then external acceptance.
4. Send exact failure evidence back for another attempt, with a ceiling of three attempts per strategy.
5. Apply the accepted diff to another clean snapshot and repeat checks before marking it verified. Baseline, each candidate attempt and each final verification use separate empty HOME/TMPDIR directories. One verified candidate is sufficient; failed alternatives remain visible.

Budgets cover per-command time, total wall time, diff bytes, files, snapshot bytes and reported token consumption. Token usage is a **post-call ceiling**: a call can overshoot, after which its patch is refused and further calls stop. The subscription CLI does not provide a hard dollar cap. Missing usage is inconclusive, never recorded as free. A verified verdict means these scenarios passed; it does not prove every application behavior.

## Current boundary

Local processes and Codex read-only mode are for owned, reviewed code; they are not hostile-code or VM isolation. Credentials are scrubbed from verification command environments, but same-user filesystem access is not a security sandbox. Use a separately credentialed VM/Sprite before accepting untrusted repositories. The generic CLI is not yet a Sprites-hosted dashboard workflow. GitHub/Sentry intake, mobile Maestro, real staging integrations, scheduled checks and Clean Fanatics historical-bug evaluation remain later stages.

Owner login now shares a ten-attempt, sixty-second throttle across the single coordinator. Forwarded IP headers cannot bypass it. The booking UI also invalidates stale polling responses when changing runs and opens evidence without a timer race. Existing destination-bound GitHub approval and restart recovery behavior remain covered by their tests; the branch-encoding claim in the attached review was previously checked against GitHub and did not reproduce.
