# Resources and Budget

**Checked** December 26, 2026. **Confidence** MEDIUM for documented findings, using the GSD classification seam. Budget figures are untested planning assumptions. Dashboard-specific entitlements remain unverified.

## What is actually included

The user already has a Fly.io account. The [official Hack-mas page](https://fly.io/hackmas/) requires an agent on Sprites using at least one Sprites connector. It lists no separate advance registration. Submission closes before midnight PST January 1, equivalent to January 2 at 13:29 IST. Use an earlier personal cutoff.

| Resource | Documented offer | Practical meaning |
|---|---|---|
| Welcome allowance | $1 once, no card, expires after seven days | Shared across eligible Fly usage, not $1 per Sprite. Verify remaining balance and expiry. |
| Free monthly allowance | $5 after adding a card, resets on the first of each month | Metered usage. Adding a card keeps Free, but exceeding the allowance automatically moves to Developer. |
| Exceeding Free | Whole month's usage becomes billable from the first cent, with the Free allowance removed | Budgeting must account for this transition, not only the amount above $5. |
| Sprite count | Three total on Free, including stopped Sprites | Cannot keep coordinator, two candidates, evaluator and template as five separate Sprites. |

Sources checked against [Free plan documentation](https://docs.fly.io/about/free-plan), [pricing](https://fly.io/pricing/?view=full) and [Sprites 2 limits](https://docs.fly.io/sprites/sprites-2/overview). The event's compute offer refers to Free. It does not promise unlimited credits.

The default image includes nine agents — Claude Code, Codex, Gemini CLI, Antigravity, Cursor, Copilot, Grok, Muse and Pi. Their executables do not include model subscriptions or API tokens. The [event rules](https://fly.io/hackmas/) explicitly require participants to bring model access. Confirm which existing subscription supports unattended use. A chat subscription is not evidence of an API allowance.

Fly prizes are $2,500 grand, $1,500 second and $1,000 Ugliest Sweater. Partner awards listed are Box $1,500, Pinecone AirPods Pro 3, WorkOS M5Stack StopWatch and Deepgram Startup Program acceptance. Special challenge winners may receive credits. These are competitive awards, not guaranteed development credits. Stacking, partner judging criteria and any participant-specific allocations need confirmation. [Official awards](https://fly.io/hackmas/).

## Resource layout and connectors

Run the trusted coordinator on one Sprite. Use two independent candidate workers during repair. Archive candidate artifacts and release a worker slot before creating the separate evaluator. See ARCHITECTURE.md for the exact lifecycle. A stopped worker still occupies its slot. Never fork the trusted coordinator into an untrusted worker.

A clean worker checkpoint can include dependencies and baseline code. Forks copy disk and services, not running memory. Labels and current network policy copy, and enabled automations can become active. Review inherited access before executing a fork. A checkpoint does not reverse GitHub or other external writes. [Forking documentation](https://docs.fly.io/sprites/concepts/checkpoints).

| Connector | Use | Allowance and scope boundary |
|---|---|---|
| GitHub, required | Read the selected repository and issue. Publish approved branch/PR through trusted coordinator | OAuth access follows the authorizing user's permissions and granted scopes. Repository-only access is not established by public docs. Inspect actual consent, then restrict gateway paths and Sprite access. |
| Model provider, required | One of OpenAI, Anthropic, OpenRouter or another available provider | Bring your own billed model account. Grants do not supply model credit. Confirm actual organization availability. |
| Box, optional | Archive sanitized release report and small evidence files | OAuth requires `root_readwrite`, even for download. Not folder-scoped. Upload cap is 50 MiB including multipart overhead, so keep report bundles small. |
| Deepgram, optional | Transcribe a recorded bug report | Own billed key. Connector supports prerecorded HTTP transcription and HTTP synthesis. No WebSocket realtime/Voice Agent. Saving/testing a key runs a charged sample of about 18 seconds. |

Connector details come from Fly's [provider catalog](https://fly.io/sprites/ecosystem/). Providers vary by organization. Generic APIs and S3-compatible stores can also use a [custom connector](https://fly.io/connectors/). Set access to deny by default, grant only intended Sprites and allowed paths. Credentials staying off the worker protects the key, but an authorized worker can still call allowed APIs. Use [connector discovery](https://docs.fly.io/sprites/sprites-2/connectors) before requesting any key.

Run the trusted Playwright acceptance driver and its restricted Chromium process on the coordinator, targeting the application in a separate evaluator Sprite. Repository code and its regression tests execute only in the evaluator. The browser must run under a restricted OS user with its sandbox enabled and without controller secrets. Validate that boundary before implementation. No Browserbase subscription is needed for this proposed design. Save screenshots and traces for successful evaluation as well as failures. Traces can contain request data, so sanitize before sharing. [Trace Viewer](https://playwright.dev/docs/trace-viewer).

## Illustrative spending scenarios

Current Sprites 2 list rates are $0.0385 per CPU-hour, $0.021875 per GB-hour RAM, $0.000683 per GiB-hour hot storage and $0.000027 per GiB-hour cold storage. Writes/listings cost $0.005 per thousand. Up to 16 GB, RAM billing follows VM usage including its kernel. [Rates](https://docs.fly.io/sprites/sprites-2/overview).

One small repair session assumes each worker uses one average CPU and 1.5 GB RAM for 15 minutes, evaluator one CPU and 2 GB for ten minutes, coordinator 0.1 CPU and 0.5 GB for 45 minutes. That totals approximately **0.74 CPU-hours and 1.46 GB-hours**, or **$0.0605 compute**. About 1.5 GiB-hours of hot data adds $0.001. Builds, kernel overhead, retries and traces can change this substantially.

| Scenario | Estimated list usage before credits |
|---|---|
| 20 sessions | About $1.24 compute/hot data, plus storage requests, retained data and idle dashboard use |
| 100 sessions | About $6.2 before those extras, already over a $5 monthly allowance |
| Retain 3 GiB for seven days | About $0.014 cold storage, excluding additional checkpoints/suspend images |
| Model example per session | 10–30 calls totaling 100k input and 20k output tokens. At hypothetical $3/$15 per million, $0.60. Twenty sessions would be $12 separately from Fly. |

The model example is arithmetic, not a provider quote or promised budget. Record actual tokens and measured CPU/RAM from the first smoke run. Keep one release job active, cap tool calls and retries, and stop or destroy resources after evidence export. Sprite spend limits are checked roughly every five minutes, can overshoot and exclude cold storage. They do not cap model charges. [Spend limits](https://docs.fly.io/sprites/sprites-2/spend-limits).

Before approved implementation, inspect the existing account's plan, balance, expiry, card status, three available slots, Sprites 2 access, connector catalog and exact OAuth consent. No dashboard allowance, partner credit, purchase or subscription was verified or changed during this research.
