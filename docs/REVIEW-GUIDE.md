# Reviewing Fixduel

Fixduel was previously called Proof. Historical commit messages, recorded demos and frozen evidence retain that name.

`main` contains the verified integration. Start with the README, then follow a single flow through the code and tests. No secrets, runtime databases, dependency directories or generated delivery archives are included.

## Development history

The original development commits have been preserved, not backdated or replaced with artificial activity:

| Commit | Change |
|---|---|
| `d790aa1` | Durable run policy and independent booking evaluator |
| `392155a` | Repair workbench, cloud execution and approval flow |
| `878a51d` | Playwright runtime packaging and production route verification |
| `368fab8` | Fly GitHub connector and approved private fixture PR |
| `c80171e` | Labelled recorded walkthrough and model access disclosure |
| `b8c4c68` | Login throttling and stale response protection |
| `123247b` | Guarded mobile run selection |
| `d75b95d` | Pinned repository profiles and validated multi-file diffs |
| `358bc73` | Bounded repair loop and immutable external verification |
| `a613150` | CLI and three labelled synthetic regression examples |
| `42fad4c` | Review fixes for polling, usage and evaluation isolation |

Following commits prepare the private source repository and its evidence. The separate `workspace-snapshot` branch imports previously uncommitted parent-folder work in topical commits made now. It has not been merged into the verified integration. This preserves that code without silently replacing one implementation with another.

## Suggested review path

1. Read `src/core/types.ts`, `store.ts` and `tests/domain.test.ts` for lifecycle and approval rules.
2. Read `orchestrator.ts`, `platform/` and the external evaluator to follow a booking repair.
3. Inspect `github.ts`, `publish.ts` and publication tests for destination and patch binding.
4. Read `src/repository/profile.ts`, `workspace.ts`, `engine.ts` and `acceptance.ts` for repository repairs.
5. Inspect `tests/repository-engine.test.ts` for timeouts, usage, cache isolation, tampered suites and fresh-copy verification.
6. Compare the original currency-converter failures with its verified patch and check matrix.
7. Run the commands in the README. Automated tests do not require model credentials.

## Evidence boundaries

The currency-converter test used controlled exchange-rate responses, not live financial data. Its verified patch was not pushed to the original repository. Candidate B was rejected, not replaced with a scripted success. The recorded booking walkthrough replays previously executed results. Fly workers and the approved connector PR were exercised, but this source publication does not imply the full hosted submission is complete.

Current model access is the user's authenticated Codex CLI. No API key is necessary in that mode. CLI model version metadata is not asserted when it was not reported. See `docs/REPOSITORY-VALIDATION.md` for review decisions and limitations.
