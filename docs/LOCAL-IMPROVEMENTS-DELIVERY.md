# Local repair improvements

Subsequent recovery, cancellation, CLI and recording repairs are documented in `docs/LOCAL-RELIABILITY-FIXES.md`. The latest verification is 184 automated tests and 36 browser journeys. The original delivery observations below remain preserved.

All six approved improvements were implemented in the existing `completion/fixduel-release` workspace on December 27, 2026. Existing work was preserved. No Sprite was created and no GitHub write or deployment was performed.

| Improvement | Delivered behavior |
| --- | --- |
| Genuine local repair | A normal durable repository run uses authenticated Codex, without an injected scripted agent. Baseline failure, proposals, checks and fresh-copy verification are saved. |
| Second repository | Owned pricing and receipts joins booking in the picker. Eight external cases cover quantity, zero, free items, cents and receipt consistency. Tests and original source stay unchanged. |
| Repair explanation | Agent diagnosis and change description appear beside baseline failures and independently verified results. Agent-reported limits are attributed separately. |
| Evidence export | Download one self-contained owner-only HTML report with source/rules, results, comparison, attempts, commands, activity and patches. Sensitive text is redacted and all content is escaped. |
| Candidate comparison | Show verification, files, added/removed lines, attempts, duration and reported tokens. Suggestions require matching verified bytes and passing independent checks. Identical patches are disclosed. Owner selection stays unchanged. |
| Recorded demonstration | A silent captioned production-UI walkthrough replays the genuine run. A temporary database contains only that run. Recording makes no model calls. |

## Observed live result

- Run `c0781f9a-71ae-4e68-9cad-9fe53f3f83c5`.
- Source commit `ca4abd559847e6d47d21e79079040f1a1177ccf4`.
- The buggy original failed the fixed business suite.
- Both strategies changed `src/price.mjs` and `src/receipt.mjs` on attempt one.
- Each passed all eight acceptance cases, type checking, unit tests and build checks, then passed again in a fresh source copy.
- Both returned the same verified patch, SHA-256 `6c5e47340196b093d395523fff5c460c60ace5b21850201b8b2e2b97c53eaa86`.
- Total repair duration was 40.802 seconds. A took 19.789 seconds and B took 20.771 seconds.
- Codex reported 126,348 tokens, 63,093 for A and 63,255 for B. These are account-usage figures, not a dollar charge or spending guarantee.

Private records, artifacts and the downloaded report are under `.proof`. Inference used the owner's saved ChatGPT authentication through the local CLI and the model service, rather than running offline on the laptop.

## Use and reproduce

The current workspace has both profiles registered. Restart the application and choose **Start a duel**, then an approved repository. Review its rules before starting. Open the saved pricing run to inspect the completed demonstration without generating another repair.

On a fresh setup, create booking with `npm run setup:booking-profile`, put its printed `PROOF_REPOSITORY_PROFILES` setting into `.env.local`, then run `npm run setup:pricing-profile` to append pricing. Setup refuses to overwrite source directories and preserves other catalog entries.

`npm run rehearse:local` performs a new real Codex pricing repair and consumes account allowance. It saves a normal approved run, a concise record and full report under `.proof/local-rehearsal`. `npm run demo:record-local` replays the latest verified rehearsal in the production UI without inference. Run `npm run build` before recording.

The new video is `demo/local-repository-walkthrough.mp4`, with a WebM original, WebVTT transcript and JSON scene/source metadata beside it. It is a silent one-minute replay of genuine saved evidence, rather than a new live repair. The recorder retains the last eligible successful pricing run when a later rehearsal fails, and validates the saved scenario before using pricing-specific captions.

## Final verification

All 170 automated tests and 36 desktop/mobile browser journeys passed with no skipped tests. Strict TypeScript, the production build and `git diff --check` passed. The genuine production HTTP recording also downloaded the complete owner report. Desktop/mobile screenshots and extracted video frames were inspected, including both files in the corrected Git diff view. The MP4 has an H.264 video stream and no audio stream.

The fresh final review identified incomplete verification records, public host-path disclosures, misleading unavailable metrics, unsafe catalog replacement and canonical Git metadata rendering. Regression tests reproduced those failures before fixes. Recommendations now require the complete frozen check IDs and matching source/attempt hashes, paths are scrubbed across public/export text, missing usage remains unavailable, catalog updates validate IDs and size before writing, and Git metadata stays outside code bodies. Review state is tied to the current run snapshot, and failed rehearsals preserve the last eligible recording pointer.

## Boundaries

This is a supervised local workflow for reviewed owned repositories. Generic Sprite execution, public hosting, a current hosted rehearsal and final submission remain separate work. Automatic merge or deployment is disabled. Missing historical metrics remain unavailable. A smaller passing patch is a review aid and does not prove lower production risk.

The exported report is inert HTML without remote resources. Sensitive patch displays are redacted and labelled unsuitable for exact application, with the original hash retained. Exact private patch downloads keep their separate owner-only endpoint.
