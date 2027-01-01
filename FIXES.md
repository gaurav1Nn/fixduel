**Code fixes and verification — December 27, 2026**

This repair pass applies to the main workspace on `completion/fixduel-release`. The existing modified and untracked files were retained. The separate `repository-adapter-delivery` checkout, private run data, Git history and remote repositories were preserved.

| Area | Corrections |
|---|---|
| Owner access | Sign-in and mutations validate the configured public origin behind a proxy. HTTPS deployments receive secure cookies. |
| Evaluator | Server errors cannot pass business checks or establish an overselling reproduction. Concurrent idempotent responses must return the same nonempty booking ID. Capacity must satisfy the original capacity-one contract. |
| Trial reporting | All five declared race trials run unless infrastructure prevents completion. Reports count completed trials, including zero when the race check never ran. |
| Browser evidence | Captures show the actual concurrent browser interaction. A shared barrier releases both users' reservation requests. Reports include observed statuses, bookings and seats. Browser business failures remain distinct from unavailable browser infrastructure. |
| Cancellation | Both repair attempts settle before cleanup finishes. Cancelling preview startup cannot retain its worker. A new run cannot queue while an earlier job is still cleaning up. |
| Resource cleanup | Failed deletion prevents additional evaluation workers. Sprite deletion waits for resource-slot release and accepts already deleted workers. Later local sandbox instances stop old preview processes and remove their workspaces. Local children exit when the coordinator disconnects. |
| Execution deadline | Runs have a 15-minute default execution budget. A Sprite coordinator obtains a bounded 20-minute keep-awake hold and releases it during cleanup. Individual platform operations and cleanup can extend beyond the job deadline while they finish. |
| GitHub publication | Complete release approval is mandatory, including for historical records. Retry recovery compares the whole Git tree. Conflicting concurrent publication requests are rejected. Connector errors retain HTTP status for recovery. |
| Public views | Public run responses omit private destinations, approval state, source-file payloads and worker identifiers. Visitor pages hide owner mutation controls. Credential redaction also handles configured secrets without standard token prefixes. |
| API inputs | Bodies must be JSON objects. Streaming reads enforce the existing size limit in bytes, including Unicode input. |
| Sprite uploads | Large patches are divided into arguments below the platform's argument-size limit. |
| Model usage | Codex token accounting sums every completed turn and rejects missing or invalid usage. Subscription token usage does not establish a dollar cost or a hard spending limit. |
| Dashboard | Navigation closes stale publication dialogs. OpenAI setup shows the correct environment variables. |
| Packaging | Runtime workspace paths opt out of static tracing, preventing the build from tracing the whole project. |

Regression tests were added from the existing business requirements. Publication test setup now supplies the complete approved baseline and release manifest. Existing publication assertions and valid test expectations remain in force.

Verification covers the full automated suite, desktop and mobile Playwright journeys, strict TypeScript and the production build. A separate complete workflow test uses real local services and Chromium with explicitly labelled scripted repair proposals. It verifies baseline failure, both passing candidates, distinct observed browser outcomes, patch artifacts, a working preview and final cleanup. It makes no model calls or GitHub writes.

| Final check | Result |
|---|---|
| `npm test` | 148 passed, zero failed or skipped |
| `npm run test:e2e` | 26 passed across desktop and mobile |
| `npm run typecheck` | Passed |
| `npm run build` | Passed without compiler warnings |
| `git diff --check` | Passed |
| Standalone package inspection | No environment files, runtime SQLite databases, delivery archives or saved GitHub configuration found outside dependencies |

The automated suite increased from 120 to 148 tests. The browser suite increased from 22 to 26 journeys. Final logs are retained in `/private/tmp/fixduel-tests-verified.log`, `/private/tmp/fixduel-browser-verified.log`, `/private/tmp/fixduel-typecheck-verified.log` and `/private/tmp/fixduel-build-verified.log`.

The booking fixture deliberately retains its original defects because the application uses it to prove failure reproduction. Existing historical artifacts retain their original suite versions. New evaluations use `booking-business-v3`, and older releases require a new evaluation and approval before publication.

Live Fly.io execution, Linux browser compatibility, authenticated model calls and external GitHub publication were not exercised in this pass. The previously verified remote fixture differs from the current local `server.mjs`. Publication correctly requires matching source bytes. Updating that remote fixture or deploying this application remains separate external work.

This pass does not merge the separate repository checkout, make private runs public, create a public demo, open a pull request, deploy infrastructure or submit the hackathon entry. Those are delivery and product tasks beyond these code repairs.
