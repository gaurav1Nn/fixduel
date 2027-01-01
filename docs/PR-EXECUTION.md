# Automatic isolated PR verification

PR reviews now has a durable execution queue and a Docker worker. It polls enabled registered repositories, builds the proposed merge, runs frozen checks on the baseline and merged code, and retains results in the owner dashboard. GitHub reads use the existing connector. No GitHub comments, approvals or merges are sent by this phase.

The coordinator reads every open-PR page up to its bounded listing limit. Both the target-base SHA and PR-head SHA identify a job. Policy, skills, commands, fixtures or image changes create another identity. A newer identity supersedes queued or active older work. Discovery continues while a long worker runs. The queue supports cancellation, delayed retries, three-attempt recovery after expired ownership, and explicit retries for incomplete runs. Reopening a PR can resume work cancelled because it closed, while an owner cancellation stays cancelled.

Each check uses separate disposable workers for the baseline and proposed merge, repeated as registered. Each worker gets the same frozen fixtures and seed. Git preparation leaves source branches and dirty working files intact. Missing immutable objects are fetched on the coordinator from the registered GitHub HTTPS destination without changing branch refs. Worker mounts contain filtered snapshots and never the source Git object store.

The worker has a read-only root filesystem and input mounts, a non-root user, no external network, dropped capabilities and restricted privileges. It creates a writable source copy and dataset only under its bounded temporary filesystem. Its initial limits are 512 MiB memory, no additional swap, one CPU, 64 processes and 128 MiB scratch. Command and overall run time limits are separate. Failed cleanup is stored in SQLite and must be recovered before fresh execution. These controls follow the [Docker run options](https://docs.docker.com/reference/cli/docker/container/run/), [resource limits](https://docs.docker.com/engine/containers/resource_constraints/) and [tmpfs settings](https://docs.docker.com/engine/storage/tmpfs/).

## Configure a repository

Use a Linux Docker daemon and a preloaded image with the registered tools. Images are pinned by a registry digest or an exact local image ID. Reviews never pull images or install dependencies. `npm run build:pr-worker` creates a Node/TypeScript image from the installed public toolchain dependencies using a private build context. It prints the immutable image setting. A custom Convex, Bun, browser or native test suite needs an image containing those additional tools and dependencies.

Set `PROOF_PR_WORKER_IMAGE` to the immutable image reference. Set `PROOF_DOCKER_HOST` only when an explicit Unix daemon socket is needed. Set `PROOF_PR_REVIEW_MANIFEST` to an external manifest. `npm run setup:pr-reviews` derives a starting manifest from existing approved business, unit, typecheck and build commands. It refuses to overwrite an existing manifest unless explicitly requested. It does not invent additional business requirements or mutation assertions.

On a Docker VM, `PROOF_PR_SCRATCH_ROOT` can select an existing shared scratch directory such as `/private/tmp`. Only the worker's freshly staged copies are mounted. Changing that setting with cleanup still pending requires restoring the earlier root or completing the recorded owned-resource cleanup. It does not change the coordinator's global `HOME` or temporary-directory settings.

Import and approve the desired skill versions in **PR reviews**, save the policy, then enable **Automatic PR reviews** for that repository. **Check open pull requests** can also queue a manual scan while automation remains off. **Run next queued review** starts an admitted job. The long-lived coordinator processes queued work without the dashboard open. Both Codex and Claude skill snapshots remain context for the later AI-review adapters. This phase executes registered commands and does not invoke those models.

## Trusted manifest

The manifest, its check scripts and optional fixture directory must be outside the reviewed source checkout. Inputs are frozen and hashed before execution. The browser cannot submit commands, paths or test evidence. A minimal configuration is shown below.

```json
{
  "version": 1,
  "profiles": [{
    "profileId": "owned-booking",
    "checksDirectory": "./checks",
    "datasetDirectory": "./synthetic-data",
    "seed": 42,
    "maxDurationMs": 300000,
    "checks": [{
      "id": "booking-business-rules",
      "category": "business",
      "argv": ["node", "/checks/accept.mjs", "/tmp/work"],
      "format": "assertions",
      "timeoutMs": 30000,
      "repeats": 2
    }]
  }]
}
```

The command starts in `/tmp/work`, or in its configured relative `cwd`. Read-only test scripts are mounted at `/checks`. A fresh writable fixture copy is at the `FIXDUEL_DATA_DIR` environment path. `FIXDUEL_SEED` is identical across baseline, merged code and repeats. Payments, notifications and other external effects must use registered local substitutes because outbound networking is disabled.

Check categories are business, security, simulation, regression, mutation, edgeCases, performance, compatibility, architecture and release. The owner selects which concrete commands provide evidence for each category. Unregistered required categories remain pending.

| Result format | Contract |
|---|---|
| `exit` | Zero exit status passes. A nonzero test failure fails. Missing tools, runtime faults or timeouts are inconclusive. |
| `assertions` | Emit one JSON object containing a nonempty `checks` list with `id`, `name`, `passed` and `detail` for every assertion. Exit zero even when an assertion fails. |
| `mutation` | Emit a `mutations` list containing `id` and `status`. Status is killed, survived, invalid, equivalent or timeout. Surviving mutations fail. Invalid baselines, timed-out mutations and an entirely equivalent set cannot pass. |

Assertions and outcome vectors must match across independent repeats. A newly failing assertion is identified separately from a pre-existing baseline failure. Existing valid failures still prevent readiness. Inconsistent repeats, changed assertion identities and missing evidence cannot generate a passing score. Scores describe registered evidence and are not probabilities of production safety.

## Verification and limits

`npm run verify:pr-sandbox` checks the actual container boundary, host canaries, resource limits, denied external connectivity, writable scratch, read-only inputs, timeout handling and removal. `npm run verify:pr-workflow` runs a synthetic pricing repository through two real queued PR revisions. It uses real Git, SQLite and Docker workers, while replacing live GitHub freshness with a local fixture check. Neither command accesses production or invokes a model.

The December 28 live workflow ran 16 workers with two repeats per command and revision. The overcharge PR was blocked. Corrected business and mutation checks passed, and the corrected report remained incomplete for eight unrun categories. Earlier evidence became stale. All created containers and temporary source copies were removed. The [retained result](evidence/pr-workflow-live.json) records those observations.

This is a general registered-check runner. Actual Clean Fanatics Convex integration requires its approved test manifest and an image with its dependencies. Native device behavior, provider delivery, production statistics, sanitized historical replay, model-based audits and automatic GitHub report publication are later milestones. The runner uses synthetic fixtures now and has no production credentials.
