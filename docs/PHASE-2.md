# Phase 2 · From a reported bug to a reusable check

Fixduel can now test the transaction a customer described, challenge a proposed fix with extra cases, and run a previously fixed case against a later approved commit.

## Try it locally

Start the app with `npm run dev`. For a fresh setup, follow the [repository registration instructions](REPOSITORY-DASHBOARD.md) and register both owned profiles. Only use reviewed repositories that you control. The generic repository workflow runs local processes, which share the host with the coordinator.

1. On the home page, open **Try the pricing challenge**. Choose a case, predict the original output, and reveal the measured result for the original and both repairs. The eight examples come from the earlier recorded Codex run on commit `ca4abd5598`. Both strategies returned the same patch. The replay uses a reviewed static extract. It needs no credentials, model calls or server-side execution.
2. Select **Start a duel** and **Owned pricing and receipts**. Enter a report such as “3 items at $12.49 each cost $49.96.” Use **Quick** to draft locally or select **Codex QA** to send the report to a separate QA planner. Continuing in Codex QA mode consumes model allowance before the repair approval step.
3. Check the pinned commit and open **Explore project**. Review editable modules, protected files, imports, dependencies and business rules. Confirm the reported case says that the total must be $37.47. If the case is wrong, leave it unapproved and create a corrected draft.
4. **Approve and start** runs the checks. If the reported case already passes, the repair stops even if another test fails. Otherwise, both strategies receive the original failure and must pass the same frozen checks. Real repairs use the signed-in Codex account.
5. Review **Overview**, **Evidence** and **Changes**. A verified candidate with an explanation can show an owner-only **Root cause analysis** with numbered excerpts, the model's assessment and the observed results from the fresh copy. The test measures the complete patch. It cannot prove which individual line caused the failure.
6. After a verified repair, select the same profile in a new duel and choose **Replay saved cases**. Review and approve the checks. Replay evaluates the pinned commit with no model calls or changes. Until the registered commit changes, it will test the same original source again. To check a later version, review the new commit and update the full revision in the server-controlled profile. A verified patch alone does not imply a merge.

For the owned booking profile, try “4 people book the last seat”, “3 retries” or “4 cancellations”. The separate booking demonstration retains its original browser and HTTP workflow.

## What the test plans do

| Plan | Behavior |
| --- | --- |
| Quick | Extracts one explicit example using a small grammar, then adds deterministic boundary cases. It asks for a clearer example if the input is unsupported. |
| Codex QA | A separate Codex call proposes a primary case and two to four distinct challenges. The server validates the data and rejects missing or invalid results. The signed-in repair agents receive the QA challenges only in feedback after acceptance fails. |
| Registered checks | Preserves the previous workflow. Saved cases are added when available. There is no report-specific reproduction gate in this mode. |
| Replay saved cases | Runs the fixed suite and saved cases on the approved source. No repairs or publication are attempted. |
| Investigate failing CI | Runs the registered type check, unit tests and build in order on a separate source copy. It stops at the first failing command. Its output helps both strategies propose fixes. A passing pipeline or a command that cannot launch does not start a repair. |

CI investigation is owner-initiated and local. It requires a runnable external baseline suite, even when a project command fails. It does not monitor or restart hosted GitHub Actions. Both repairs must pass every registered command and business check, including a repeat on a fresh source copy. Existing restrictions on protected files remain in force.

Only the two owned adapters support generated scenarios. Pricing accepts integer quantities from 0 to 1,000 and unit prices or receipt amounts from 0 to 1,000,000 cents. Booking supports 2–8 concurrent calls with one seat. The original frozen pricing suite still includes the sub-cent rounding case. Other approved profiles retain their registered checks and support local CI investigation.

## Why the model cannot change the expected answer

The QA planner proposes data such as a quantity and unit price. The coordinator calculates the expected result through a trusted program in `fixtures/repository/scenarios.mjs`. Multiplying 1,249 cents by three gives 3,747 cents. The repair strategies cannot supply a different expected amount through the QA response. The frozen suite digest includes the plan and the runner digest, so changing either invalidates the old approval.

Codex QA uses a temporary working directory and a read-only CLI configuration. This is a local workflow for trusted code. Reported QA tokens count toward the same repair budget. Usage is reported after each call, so a single call can exceed the remaining budget. Quick planning and replay need no model. Quick repairs still consume model allowance after approval.

Regression memory comes from completed SQLite runs for the same registered ID and repository path. It reuses up to 12 recent distinct reported inputs that failed on the original and passed on an independently verified patch. Earlier runs with no structured reported case are excluded. A saved case carries a private link to its earlier run. The public result omits these cross-run references, the project map, CI command logs, and internal profiles. Public sharing still exposes the reviewed title, report, business checks and redacted diff.

## GitHub intake and project inspection

**Import a GitHub issue** reads one open issue by number through the configured GitHub gateway. Select the correct repository first. Registered profiles need a configured GitHub destination. The booking demo uses its existing configured target. Preview the issue and suggested reproduction rule before choosing **Use this issue**. Edit the imported draft and remove private data before continuing. The issue number is retained in the editable report. Pull requests, closed issues, unrelated URLs and arbitrary repository requests are rejected. Import performs no GitHub writes. A pull request still requires separate owner approval of the evaluated patch and destination.

**Explore project** reads the registered commit from Git without executing repository code. The owner-only map summarizes JavaScript and TypeScript modules, package names and recognizable imports. It scans up to 64 source or manifest files within a bounded byte and time budget. Large or excluded files can result in a partial map. Dynamic imports and path aliases may be missed. The Git installation must support `--no-lazy-fetch`.

## Reproducible verification

Run `npm test`, `npm run build`, `npm run typecheck`, `npm run test:e2e` and `npm run doctor`. Run build and type checking sequentially.

For the returning-bug demonstration, run `npm run test:e2e -- tests/e2e/phase2-flow.spec.ts` after building. It uses temporary Git revisions, SQLite, and the packaged production server. The initial repair proposals are scripted test inputs. A later revision passes the original two test-fixture checks while charging $49.96 for three $12.49 items. The saved case catches the incorrect total and links back to the prior verified repair. The isolated server has no live model or connector credentials.

![Packaged app detecting a returning overcharge on a temporary test repository](phase-2-regression.png)

The QA CLI and GitHub tests substitute only the external service boundaries. No new live inference, GitHub writes, Sprite workers, public deployment or submission were used for this verification. The interactive pricing challenge separately replays [previous genuine Codex results](LOCAL-IMPROVEMENTS-DELIVERY.md).
