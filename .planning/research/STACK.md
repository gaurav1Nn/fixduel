# Technology Stack

**Project** AI release engineer  
**Checked** December 26, 2026  
**Status** Proposal for approval. No implementation performed.  
**Evidence confidence** MEDIUM, returned by GSD `classify-confidence` for verified Context7 and web research. Design choices below are recommendations, not tested compatibility claims.

Use TypeScript throughout. The dashboard, run coordinator and patch tools can share types, while Sprites provide the separate Linux computers that execute repository code. Build a small explicit agent loop before adding an orchestration framework.

## Recommended baseline

| Layer | Recommendation | Reason and verified boundary |
|---|---|---|
| Runtime | Latest patched Node.js 24 LTS | Remains LTS and meets the Sprites JS SDK's Node 24 requirement. Node 26 is also LTS, but adds no needed capability for this deadline. [Node releases](https://nodejs.org/en/about/previous-releases), [SDK source](https://github.com/superfly/sprites-js) |
| Dashboard and HTTP API | Next.js 16 stable, App Router, TypeScript 5.1+ | Familiar React model and one language for UI and server. Official Next minimum is Node 20.9, which is a minimum compatibility value, not a reason to choose an EOL runtime. Resolve and lock the current secure stable patch after approval. [Installation](https://nextjs.org/docs/app/getting-started/installation), [v16 guide](https://nextjs.org/docs/app/guides/upgrading/version-16) |
| Durable coordinator | Separate long-running TypeScript process in trusted Sprite | A dashboard request creates a stored job and returns. The coordinator resumes queued work after restart. Keep repository execution outside this Sprite. |
| State | SQLite file on trusted durable disk | One owner and one active release job make local transactions sufficient. Store run stages, events, artifact references and approval records. Keep large traces as files. |
| SQLite access | Small adapter around Node 24 `node:sqlite` | Avoids a separate database account. Its documented stability is release candidate, so isolate its API and verify the chosen Node patch. Use short transactions. [Node 24 SQLite docs](https://nodejs.org/docs/latest-v24.x/api/sqlite.html) |
| Sandbox access | `@fly/sprites` at least 0.3.0, wrapped behind one adapter | Official Sprites 2 compatibility docs supersede Context7's stale 0.2.3 result. Exact latest npm version could not be independently retrieved. Confirm registry metadata and lock the tested version before implementation. [Compatibility](https://docs.fly.io/sprites/sprites-2/sdks) |
| Browser evaluation | Current stable `@playwright/test`, Chromium only | The trusted coordinator owns the acceptance driver and a restricted Chromium process. It targets the app in the evaluator Sprite. Repository tests run separately in that evaluator. Current docs support latest Node 22, 24 and 26. Install matching browser dependencies and validate the OS sandbox before use. Never fork the credentialed coordinator as a worker. [Requirements](https://playwright.dev/docs/intro) |
| Agent/model | Bounded TypeScript tool loop using one selected model connector | Two candidate workers can use different instructions with the same model. Separate models are optional. Limit calls, tool output, wall time and concurrent runs. Validate model tool calls before execution. |
| Business checks | Existing repository tests plus controller-owned acceptance tests | Derive new tests from confirmed expected behavior. Require failing-baseline and passing-repair evidence. Never alter valid tests to accept a patch. |

## SDK versus CLI

Prefer the SDK for command streams, lifecycle status and supported checkpoint operations. Use current flyctl for missing operations. The verified latest release is **v0.5.42**, published December 24. Sprites 2 guides require **v0.5.34 or later**. The legacy `sprite` CLI does not work with Sprites 2 organizations. [Release](https://github.com/superfly/flyctl/releases/tag/v0.5.42), [Sprites 2 overview](https://docs.fly.io/sprites/sprites-2/overview).

| Need | Proposed implementation |
|---|---|
| File read/list/delete | Execute a bounded fixed command. Several SDK filesystem helpers return 409 on Sprites 2. |
| Transfer patch | Use stdin or file transfer. Do not interpolate model text into a shell command. Review file ownership after SDK writes. |
| Fork | Use the documented Sprites 2 HTTP fork endpoint or flyctl fallback until the pinned SDK method is verified. |
| Browser target | Private service URL with explicit access. SDK port-forward helpers do not reach Sprites 2. |

These limitations are documented in the [SDK guide](https://docs.fly.io/sprites/sprites-2/sdks). Raw HTTP must explicitly select API version `2026-12-01`. Keep API compatibility details inside the adapter, away from product screens.

## SQLite versus Convex

| Choice | Benefit | Cost for this week |
|---|---|---|
| **SQLite, recommended** | One deployment, direct local transactions, easy inspection while learning | We build event polling, a small durable queue and backup/export. One coordinator instance owns the database. |
| Convex, defer | Managed database and reactive UI updates fit the user's existing learning direction | Adds another deployment and authorization boundary. External operations use actions. Convex Node actions have a documented 10-minute limit, so repair execution still belongs on Sprites. [Actions](https://docs.convex.dev/functions/actions) |

Convex is a reasonable later choice for multiple users and live collaboration. It does not replace the sandbox, trusted evaluator or GitHub approval gate. Defer React Native, Redis, a vector database, multi-agent frameworks and extra hosting platforms for this browser-focused demo. No package installation is part of this research stage.
