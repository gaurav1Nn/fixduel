# Project Research Summary

**Project** Personal AI release engineer  
**Domain** Supervised repository repair and release evidence  
**Researched** December 26, 2026  
**Confidence** MEDIUM. Proposal awaiting owner approval, with no implementation performed.

## Executive Summary

Build a narrow Next.js/TypeScript repair demonstration. Confirm expected behavior, reproduce a real bug, generate two independent patches, evaluate both against unchanged checks, and publish only the explicitly approved result. Its distinction is inspectable failure-to-pass evidence. Parallel agents alone do not establish quality, and passing checks cannot guarantee whole-application correctness.

Recommend TypeScript, SQLite and one trusted coordinator Sprite supervising disposable workers. First prove platform access, clean forks and a restricted external browser, then one genuine failing baseline and one passing patch. Only then add parallel repairs. The main risks are evaluator contamination, inherited privileges, unreliable race reproduction and deadline-consuming setup. Keep repository execution outside the coordinator, preserve original baseline checkpoints, and treat infrastructure failures as inconclusive.

## Key Findings

### Recommended stack

Use Node 24 LTS, Next.js 16, TypeScript, a small explicit model tool loop and Playwright. SQLite suits one owner and one active job, keeping transactions and recovery in one deployment. Convex would add deployment and authorization work while repair execution still needs Sprites. Defer it until collaboration justifies that cost. Isolate Node's release-candidate SQLite API behind an adapter. See [STACK.md](STACK.md).

Documented Sprites 2 compatibility requires JavaScript SDK ≥0.3.0 and flyctl ≥0.5.34. Exact latest SDK remains unverified. Pin tested versions after approval. Several filesystem helpers and port-forward helpers fail on Sprites 2. Prefer a platform adapter with documented HTTP fallback and explicit API version `2026-12-01`. [SDK compatibility](https://docs.fly.io/sprites/sprites-2/sdks), [API](https://docs.fly.io/sprites/api/2026-12-01).

### Expected features

Must-have scope is curated intake, approved acceptance criteria, genuine baseline failure, two actual patches, independent evaluation, evidence comparison, bounded execution, approval-bound publication and a restricted public demo. Show neither-passed, identical-patch, timeout and unreproduced outcomes honestly. Booking checks cover capacity, concurrent requests, idempotency, cancellation, ownership and persisted counts. Never weaken valid tests. See [FEATURES.md](FEATURES.md).

Box evidence export and editable voice intake are stretch features. Defer hostile repositories, multiuser operation, React Native, unrelated Convex work, automatic merge/deployment and broad language support.

### Architecture approach

The proposed coordinator C owns credentials, criteria, ledger, external acceptance driver and verdict. Repair A/B own candidate files. Evaluator E executes repository code and regressions. A restricted, sandboxed browser on C visits E with only service-scoped authorization. Never run repository scripts, packages or Playwright configuration on C. Browser isolation and private service reachability remain technical probes. See [ARCHITECTURE.md](ARCHITECTURE.md).

Free allows three total Sprites, including stopped ones. Use C+A+B during repair. Export both patches to C, verify receipt, delete B, then fork E from A's retained **original clean checkpoint**. Evaluate one patch, delete E, and recreate E from that same checkpoint for the other. Never use repaired A as evaluator source or assume its checkpoints survive deletion. Forks inherit configuration and can inherit enabled automations, requiring a sanitation/grant audit. [Limits](https://docs.fly.io/sprites/sprites-2/overview), [fork semantics](https://docs.fly.io/sprites/concepts/checkpoints).

### Critical pitfalls and resources

- Prevent evaluator tampering with external criteria/results and fresh baseline-plus-patch evaluation. Local regression reports remain untrusted.
- Prove overlapping requests and persisted outcomes. Screenshots and repeated passes do not prove every interleaving.
- Treat repository text as data. Keep publishing grants off workers and bind approval to exact source, patch and destination.
- Check inherited credentials, network rules and connector grants. Checkpoints cannot reverse external writes.
- Enforce one active job and separate compute/model budgets. Preinstalled agents include no model entitlement.

Documented Free allowances are $1 welcome credit expiring after seven days and $5 monthly after adding a card. Exceeding Free makes the month's usage billable from the first cent. Spend limits can overshoot and exclude cold storage, so they are not hard caps. Research estimates roughly $1.24 for 20 small sessions' compute/hot storage, versus a hypothetical separate $12 model budget. Neither is measured or promised. [Free plan](https://docs.fly.io/about/free-plan), [spend limits](https://docs.fly.io/sprites/sprites-2/spend-limits). See [RESOURCES.md](RESOURCES.md) and [PITFALLS.md](PITFALLS.md).

## Implications for Roadmap

These estimated sessions require owner approval before code. Dependencies determine order.

| Phase | Suggested window | Deliverable and done criteria | Risk addressed |
|---|---|---|---|
| 1. Platform tracer | Dec 26–27, 1–2 sessions | Verify actual account limits, SDK/API, connector consent, sanitized fork and trusted browser reach. Prove browser has no controller secrets and repository code never runs on C. | Invalid platform assumptions |
| 2. Single repair evidence | Dec 27–28, 2 sessions | Approve fixture rules. Golden external suite genuinely fails baseline, then passes one real patch alongside unchanged regressions. Record race overlap, persisted state and suite/patch identities. | False success and weak reproduction |
| 3. Parallel lifecycle | Dec 28–29, 2 sessions | Two workers start identically. Prove export/delete-B/fresh-E sequence, cancellation, restart reconciliation, cleanup and visible limits. | Slot exhaustion and contaminated evaluation |
| 4. Review and publication | Dec 29–30, 1–2 sessions | Compare evidence and costs. Publish exact evaluated diff only after approval. Reject stale approval and protect public job creation. | Unauthorized writes and public compute abuse |
| 5. Rehearsal and submission | Dec 31–Jan 1, 1–2 sessions | Rehearse live flow and labelled recorded fallback. Prepare public code/demo, connector names, description, social post and actual form submission. Preserve acknowledgement. | Deadline and outage risk |

If account/platform probes fail, use only an explicitly supported alternative, such as separately hosted trusted coordination or approved paid capacity. Otherwise reduce the live scope and label limitations. Never move untrusted execution onto C to fit quotas.

Phases 1–3 need deeper planning research. Phase 4 needs targeted connector, approval and auth validation, while ledger/UI patterns are standard. Phase 5 uses standard packaging, with event rules rechecked.

## Confidence Assessment

| Area | Confidence | Remaining gap |
|---|---|---|
| Stack | MEDIUM | Exact pinned versions and runtime compatibility |
| Features | MEDIUM | Repair efficacy and delivery effort unmeasured |
| Architecture | MEDIUM | Browser isolation, fork integrity, recovery untested |
| Pitfalls/resources | MEDIUM | Actual entitlements, latency and spend unknown |

Official sources support documented capabilities, not this implementation's safety or reliability. Formal scoring and award stacking remain unknown. No numerical winning probability is defensible.

## Sources and submission boundary

Sources above aggregate the five research documents. The [official event page](https://fly.io/hackmas/) lists Sprites plus a connector, submission before midnight January 1 PST, and results January 4–7. Plan around **January 2, 2027, 13:29 IST**, with an earlier personal cutoff. The account already exists. No separate advance registration is listed, but the submission form is still required. Research does not authorize publishing, purchases or submission.
