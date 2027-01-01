**Approved repository repairs in the dashboard**

[Phase 4](PHASE-4.md) adds the optional `execution` field on each catalog entry. Choose `local` or `sprites`. The owner can also prepare a new assignment from a failed check using its private source run ID.

[Phase 2](PHASE-2.md) extends this original workflow. A dashboard request can now select a server-defined test plan with the optional `qa` field. The coordinator still owns the test code, permitted inputs, project commands and expected business outcomes.

Phase 1 adds repository intake and repair review to the existing workbench. The booking demonstration remains available. Registered repositories use the existing local repository engine and the authenticated Codex CLI, Claude Code, or one of each. Choose under **Who writes the fixes** when starting a duel.

Choose Start a duel, then select an approved repository. Enter the observed bug and review the exact Git commit, editable files, protected paths and fixed business criteria. Approve the rules to start execution. Each strategy can make up to three attempts within its configured budget. A passing attempt must pass again in a fresh source copy.

The Evidence tab shows every attempt, command outcomes, acceptance results and independent verification. The Changes tab shows the complete verified diff across files. Verified patches can be downloaded. Profiles with an approved GitHub destination can open a pull request through the existing connector after owner approval. Publication rejects a changed target commit, changed profile or suite, a different destination and modified patch bytes.

**Booking setup**

Run `npm run setup:booking-profile` once to create an owned Git repository under `.proof/booking-profile`. The command creates a deliberately buggy baseline, protected unit/build files, a TypeScript check and an external eight-scenario business suite. It does not call a model or write to GitHub. Existing directories are never overwritten.

Set `PROOF_REPOSITORY_PROFILES=.proof/booking-profile/catalog.json` in the server environment or ignored `.env.local`, then restart the app. The current development workspace has this registration created and its environment setting configured. Existing credentials were preserved.

**Register another owned repository**

Create a profile using the existing CLI format. It names a local Git root, a full immutable commit SHA, allowed and protected paths, exactly three commands named `typecheck`, `unit` and `build`, an external acceptance suite, and execution budgets. Commands must already work with the available dependencies. Automatic dependency installation is outside this phase.

The catalog is a JSON array stored in a server-controlled file. Relative profile paths resolve from that catalog file.

```json
[
  {
    "name": "My application",
    "profile": "./profiles/my-application.json",
    "criteria": [
      "Two items priced at $10 each cost $20.",
      "The receipt displays the charged total."
    ],
    "github": {
      "repo": "owner/my-application",
      "base": "main"
    }
  }
]
```

The `github` entry is optional. Its target branch must still point to the profile's pinned revision when publishing. A connected GitHub gateway is also required. The browser sends the profile ID, title, report and optional test plan choice. A replay only requires the profile ID and replay choice. Profile paths, commands and registered criteria are read from trusted server configuration and frozen before approval.

Profiles support UTF-8 text repositories and modifications to existing regular files. Symlinks, submodules, binary patches, file additions/deletions, renames and permission changes are rejected. Existing executable permissions are preserved. Tests, configuration, package manifests, lockfiles and migrations remain protected even if an allowed glob overlaps them.

**Execution and evidence boundaries**

Registered repository runs default to local processes on the coordinator. Only register code you have reviewed and own. An explicit Sprite registration sends checks and the committed snapshot to disposable workers. Proposal generation stays on the coordinator. The existing booking demonstration retains its separate Sprite adapter.

Public views omit the private profile, host paths, full execution report and GitHub destination. Raw repository patch and execution-report downloads require owner authentication so exact artifact bytes cannot bypass display redaction. Owner-approved public runs expose the selected public metadata, checks and diff. Model usage can exceed a token ceiling within a single call before the result reports usage. No hard dollar cap is asserted.

The automated integration tests use labelled scripted proposals to exercise retries, multiple-file patches, real Git snapshots, checks and independent verification without paid model calls. Live model and remote publication validation are recorded separately when exercised.

Subsequent local improvements add a pricing/receipt profile, attributed explanations, candidate comparison with verified-hash checks, and an owner-only full HTML evidence report. A genuine Codex rehearsal completed on December 27, 2026. Both strategies passed all eight pricing scenarios and project checks in fresh copies, producing the same patch. See `docs/LOCAL-IMPROVEMENTS-DELIVERY.md` for observations and reproduction commands.
