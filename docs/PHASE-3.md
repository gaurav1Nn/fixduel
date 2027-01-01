# Phase 3 · From the first failure to release review

Fixduel can catch a regression before someone reports it. The owner decides what to investigate, what context the repair agents receive and which patch to review.

## Demo walkthrough

Run `npm run dev` and open the [owner inbox](http://127.0.0.1:3100/#/inbox). For a new installation, follow the [registration guide](REPOSITORY-DASHBOARD.md) and set up the owned pricing profile first. Use only trusted local code.

1. **Catch a failure.** Select the pricing repository, choose **Review monitoring**, read the pinned commit and rules, then choose **Enable monitoring**. Open **Last check** to see the measured failure on the intentionally buggy pricing fixture. The check uses zero model tokens.
2. **Give the team context.** Under **Project memory**, save a convention such as “Keep prices in integer cents until display.” Select **Assign work**. The chosen repository follows you into the form.
3. **Describe the bug.** Enter a title, choose **Dictate a report** and **Start listening**, then say “Three items at twelve dollars and forty-nine cents cost forty-nine dollars and ninety-six cents.” Stop, check the transcript, optionally select **Format numbers**, then **Use transcript**. The equivalent typed report is “3 items at $12.49 cost $49.96.”
4. **Review the assignment.** Use **Quick** and continue to the rules. Confirm the note and the expected total of $37.47. Return to **Inbox** and select **Manage**. Make the assignment urgent and add a blocker. Opening the blocked assignment shows why execution cannot start. Clear the blocker to allow approval.
5. **Read the standup.** Expand **Read the update** to see which checks failed and which decisions need you. Each entry opens its evidence or approval screen.
6. **Assess a repair.** Open a previously verified repository duel. Under **Overview**, select **Review release plan**. Inspect the six checks, affected files and recovery steps. Switch fixes and reopen the plan to review that specific patch.

The demo can use a saved verified repair for the last step. Starting a new repair or requesting **Codex QA** consumes model allowance. A saved pricing challenge on the home page is a separate public example.

![Owner inbox on a temporary pricing repository with one failed check and one assignment awaiting approval](phase-3-inbox.png)

## How the work is tracked

The Inbox reads the same SQLite runs as the Duels page. A blocker on an assignment awaiting approval prevents the server from starting it, including from another browser. Priority changes the order of open work. It does not start a job or interrupt another run.

The standup uses the browser's local calendar day. Completed work includes passing check-only runs and opened pull requests. Failed checks and failed runs count on the day their status changed. Pending approvals, verified fixes awaiting review, blocked tasks and active work carry over. Changing priority or visibility leaves the status date intact.

Project memory holds up to ten notes of 300 characters per registered ID and resolved checkout path. It carries across commits. Repeated failures on at least two distinct commits in the latest 40 eligible runs can become draft notes. The owner chooses which ones to save. Each new repair takes a snapshot for both strategies, so later edits and deletions affect future assignments. The notes are advisory and cannot change the acceptance criteria. Keep secrets out of notes and review generated text and patches before sharing them.

English dictation uses browser speech recognition for up to 45 seconds. The browser may send audio to its speech provider. Fixduel stores no audio. Only **Use transcript** replaces the typed report. Voice input cannot approve a run or publish a change. Typing remains available when recognition is unavailable.

## What runs with the dashboard closed

The Next.js server starts a timer in `src/instrumentation.ts`. It checks enabled profiles every 30 seconds while the Node process is awake. The first check is requested on opt-in. A later check runs when the trusted profile's full Git revision changes. Review a new commit before updating `repository.revision` in the server-controlled profile. Local edits, a new Git HEAD and GitHub activity alone do not advance the approved revision.

Monitoring runs the registered acceptance suite and saved regression cases on a local copy. SQLite reserves the worker and records the revision in one transaction, so two processes cannot launch the same check together. Recovery can retry an interrupted check while its watch remains enabled. A completed check with a failing result stays visible for investigation. A change to the approved rules, paths, commands, budgets, suite or runner pauses monitoring for review. **Stop monitoring** prevents future checks. Cancel an in-flight run separately.

Monitoring requires a running server and executes trusted code on the host. It makes no model calls, repairs, pull requests or deployments. It needs no Sprite worker.

## What readiness means

The owner-only assessment checks the approved rules, exact selected patch, business evidence, project checks, release record and pinned source. A passing assessment means the saved repair is ready for owner review. GitHub configuration appears separately. A pull request still requires its own approval and remote branch check.

Potential impact follows imports back from the changed files to callers and protected tests at the pinned revision. The bounded JavaScript and TypeScript scan can miss aliases, runtime calls and new dependencies. Inspect external consumers separately. The rollback plan identifies the original revision and patch digest, distinguishes unmerged work from a deployed change, and describes a scoped revert and retest. It performs no rollback.

## Verification

Run `npm test`, `npm run build`, `npm run typecheck`, `npm run doctor` and `npm run test:e2e`. Run build and type checking sequentially.

For the closed-dashboard demo alone, run `npm run test:e2e -- tests/e2e/monitor-flow.spec.ts` after building. It starts a packaged server with a temporary Git repository and SQLite database, captures the first failure, confirms the project note in a new draft, closes the page and approves a repaired revision in the test profile. The server records a passing check without a model. Browser voice tests use simulated recognition events.

A separate read-only assessment of the [earlier genuine Codex pricing repair](LOCAL-IMPROVEMENTS-DELIVERY.md) passed all six readiness checks. Seven original failures were resolved, and the plan identified `src/price.mjs` and `src/receipt.mjs` with five recovery steps. The profile had no GitHub destination. This assessment reused saved evidence without launching a new model run.
