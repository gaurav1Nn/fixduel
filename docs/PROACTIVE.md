# Proactive release checks

Fixduel can investigate a pinned checkout overnight, surface a regression before a merge, and use verified repairs to recheck open pull requests. All findings stay in the private owner workbench.

## Try the booking and pricing workflow

1. Open **Inbox**, choose the local booking or pricing repository, then select **Set schedule**. The schedule editor starts with Investigator, 12 scenarios, and 02:00 in your browser's time zone. Saving opts that repository in. Existing monitors and PR watches keep their own settings.
2. Choose **Investigate now** for an immediate check or leave the server running until the scheduled hour. Both options use the same daily allowance. If another job owns the worker, the request waits.
3. Open **Morning briefing**. Expand a report to see the exact inputs, expected and observed behavior, commit and seed. The Inbox count includes undismissed PR regressions and current investigations with confirmed failures. The briefing prioritizes those reports and separately counts reports from the past 24 hours.
4. For a confirmed investigation failure, choose **Edit schedule**, select **Repair engineer** and save. Open the proposed repair and choose **Prepare assignment**. Review the rules and local execution budget before choosing **Approve and start**. Reopening the same proposal returns the existing assignment.
5. Use **Stop investigations** to return to Observer. It cancels pending and running investigations for that repository. An assignment already created has its own approval and cancellation controls.

| Mode | What happens |
|---|---|
| Observer | The Inbox presents existing evidence. No new nightly work starts. This is the initial state. |
| Investigator | Fixduel runs isolated checks and prepares a proposal for a reproducible failure. |
| Repair engineer | The owner can turn a proposal into a private assignment. Model work still requires separate approval. |

The [PR worker setup](PR-EXECUTION.md) describes the pinned Docker image, Docker socket and scratch directory. Investigations use the existing worker image. They need a local registered booking or pricing profile and do not need a GitHub connection or a PR manifest. The server must be running and Docker available. A sleeping computer cannot run the schedule. When it wakes, the scheduler can catch up on the current day without starting a backlog. The schedule uses the saved time zone and the calendar date, including daylight saving changes.

## What counts as evidence

Each booking or pricing investigation chooses 1 to 24 scenarios from a daily seed. Two separate offline Docker workers run the same inputs against the same approved Git commit. Pricing covers free items, quantities, fractional prices, cent rounding and receipts. Booking covers overlapping requests for the last seat, concurrent retries, ownership, and delayed cancellations after a seat has been rebooked. A disagreement or missing evidence is inconclusive. A failure on the registered commit establishes a problem on that commit. It cannot by itself identify the PR that caused it.

The server saves settings, pending work and results in SQLite. The global execution claim prevents overlapping repairs and investigations. An interrupted investigation becomes inconclusive when the next coordinator claims the worker. The daily allowance is spent when execution starts. The briefing includes the latest investigation and the six previous reports per project. Changing the approved commit, configuration, worker, fixture or examples pauses the schedule. Review the new inputs before resuming. A dismissed report can be restored. Future reports have distinct identities.

A repair assignment freezes the investigation plan alongside the approved acceptance suite and saved regression cases. The existing local repair process first reproduces every reported failure. Each candidate must then pass all the checks on the edited copy and again on a fresh copy. Only independently verified fixes teach regression memory. The latest 12 distinct eligible inputs are retained for replay. Local repairs use Codex and the repository's configured limits. Nightly checks and the briefing use zero model tokens.

## Pull requests and release decisions

Enable **Automatic PR reviews** under [PR reviews](PR-EXECUTION.md) for baseline and proposed merge comparisons. The morning briefing compares the same assertion on both revisions. It shows existing failures, new regressions, incomplete evidence and verified corrections separately. A corrected assertion can still leave other required categories incomplete. The briefing links to the private evidence and highlights changed files, registered criteria and possible direct callers when the approved project map matches the base. The map is advisory and can miss dynamic imports.

PR proposals describe the change to investigate. Automatic conversion to a local repair assignment is limited to confirmed investigations on a registered commit. PR code may differ from that commit. The Inbox also checks release readiness for selected repository repairs awaiting review, using saved evidence. Publication, merging and deployment never start from a briefing.

Enable **Automatic pull request checks** under **Déjà Bug** to replay newly learned cases even on unchanged open PRs. It follows the existing trusted branch and fork restrictions. The legacy pattern check runs trusted same-repository code in temporary copies on the host. The separate PR review and nightly booking and pricing workflows use Docker isolation. The watcher considers the first 100 open PRs and processes up to five changed checks per poll. After an update to the scenario interpreter, review any paused local monitors before resuming them.

## Optional anonymized examples

The default dataset is synthetic. To include previously approved numeric examples, set `PROOF_HUNT_EXAMPLES` to a canonical absolute path outside all Git checkouts. The file must be regular, at most 16,000 bytes and without symbolic or hard links. A valid file looks like this.

```json
{
  "version": 1,
  "pricing": [{"cents": 1249, "quantity": 3}],
  "booking": [{"kind": "rebook", "count": 4}]
}
```

Either array may be omitted. Provide 1 to 128 distinct rows in total. Prices and totals must be between 0 and 1,000,000 cents, with integer quantities from 0 to 1,000. Booking kinds are `race`, `retry`, `ownership` and `rebook`, with counts from 2 to 8. At most half the scenario allowance uses these examples. Unknown fields, customer records and expected results are rejected. No production connection or data extraction is performed.

## Verify locally

Run `npm run verify:investigations` with the configured local Docker worker. It creates two temporary Git repositories and a separate SQLite database. It runs two workers per project, checks the daily limit, confirms failures become private assignments awaiting approval and removes the temporary projects. It makes no model calls or GitHub requests.

## Clean Fanatics on macOS

This optional registration uses a trusted local checkout and a reviewed Git commit. It appears in the private **Inbox** even when there is no booking or pricing catalog. It has two modes, **Observer** and **Investigator**. Registering the app leaves it in Observer on first use.

| Check | Evidence required |
|---|---|
| Competing bookings | Two customers with distinct addresses see the same 30-minute slot. Two concurrent requests reach a disposable Convex backend. One pending reservation must remain for the winner and the other customer must receive the unavailable response. |
| React Native checkout | Jest must run both the payment hook and bill summary suites with simulated services, without skipped tests or runtime errors. |
| Swift notifications | The macOS fixture must compile and complete its checks for image attachments, allowed origins, size limits, deadlines and one-shot delivery. Responses are simulated. |

The booking test uses a real local database because two requests can observe the same availability before either writes. The check counts stored reservations after both requests finish. A successful HTTP response by itself cannot establish that the database is consistent. The checkout and notification tests cover host behavior. They do not exercise an iPhone, Android emulator, payment provider or push delivery service.

### Use the local preset

On this Mac, `.proof/app-checks.env` contains the three registration values for the tested revision. Run `npm run start:app` to load it with the production build, or `npm run verify:app` for a one-off verification. The normal start command ignores the preset. Neither the preset nor the executable goes into Git. On another machine, use the settings below with the normal start command, or save the three variables as plain assignments in your own `.proof/app-checks.env` for `start:app`.

### Run a private verification

Use macOS with the Command Line Tools, Git, Node 24, a compatible local Convex executable and the monorepo's trusted dependencies already installed. When Fixduel uses a newer Node release, it also looks for Homebrew's Node 24 for the Convex action executor. Use a full commit ID you have reviewed. The following example assumes the two projects are siblings and the specified binary is available locally.

```sh
export PROOF_APP_CHECKOUT="$(cd ../clean-fanantics-org/app && pwd -P)"
export PROOF_APP_REVISION=53ce42da679ea2d302c980b4ad912f804b20efd7
export PROOF_APP_BACKEND="$PWD/.proof/tools/convex/precompiled-2026-12-21-26984c6/convex-local-backend"
npm run verify:app
```

The verifier uses a temporary SQLite database, requests one investigation through the scheduler and prints the three results. It exits unsuccessfully if any check fails or stays inconclusive. It leaves the owner's schedule and daily allowance untouched. The executable is local tooling excluded from Git and the production bundle. Set the path to your own compatible executable on another machine.

### Schedule checks

Start Fixduel with the same variables in its environment or put their absolute values in Fixduel's local environment file. Open **Inbox → Clean Fanatics → Set schedule**, confirm the commit, choose the hour and save. **Investigate now** uses the same daily allowance. **Stop investigations** cancels queued or running work. A changed registered commit, backend path or executable digest requires review before the schedule resumes. Move the pin deliberately when adopting a new revision. A local branch advancing does not change the pin.

Each run stages selected Git blobs twice, excluding uncommitted edits and environment files. Each round uses separate scratch directories and a new local database. The macOS sandbox limits writes to scratch and blocks network access for Jest and Swift. The backend workflow can use loopback TCP and Unix sockets in its scratch directory. Its temporary credentials come from the fixture. The local manifest used for dependency resolution must match the staged root package manifest. The runner uses the host's installed third-party packages, which are trusted and are not frozen by the commit. Use only reviewed commits and trusted local dependencies. Never use this registration for untrusted pull requests.

Both rounds must agree for a confirmed finding. A crash, setup issue or conflicting result is inconclusive. The briefing includes a short description and investigation hints, without command output, filesystem paths or credentials. The adapter cannot create repair assignments, call a model, publish, merge or deploy to a live service.
