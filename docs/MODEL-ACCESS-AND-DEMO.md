# Current model access and rehearsal disclosure

The user selected the existing ChatGPT-authenticated local Codex CLI for development and demo rehearsal. The main project's ignored `.env.local` now sets `PROOF_AGENT=codex`. Existing key entries were preserved without being printed or used. Separate OpenAI API credits are not used for this mode; the account's Codex limits apply. Fly.io resource usage is separate.

The model is not running offline on the laptop. Fixduel launches the local CLI, which uses OpenAI's model service through the saved ChatGPT login. Candidate patches still pass through the independent evaluator and explicit publication approval.

## Rehearsal video

`scripts/record-demo.ts` records actual application screens from previously completed, genuine repair and publication runs. The footage is explicitly labelled as a recorded walkthrough. It makes no new model calls, creates no new GitHub repository or PR, and never displays an API key or owner credential. The live GitHub account check is read-only.

The local recording shows:

- A real Codex-generated candidate that failed three checks and a separate real candidate that passed seven.
- The fixed external business checks and actual browser screenshots, including the baseline's negative remaining capacity and the repair's valid capacity.
- Actual source changes and persisted execution events.
- The separate, explicitly approved private GitHub publication rehearsal. PR #1 remains unmerged and its bytes match the evaluated Candidate B patch.
- The actual connected account through Fly's GitHub OAuth gateway.

The recording includes captions for silent viewing. A narration can be added by the user. No music or generated voice is included.

## Exact wording for this development rehearsal

“This is a recorded walkthrough of genuine Proof repair runs. Development used a local Node.js coordinator and the owner's ChatGPT-authenticated Codex CLI; model generation used that account's Codex allowance. Independent Fly.io worker lifecycle and clean-fork evaluation were verified separately, and the Fly GitHub connector was used to create an explicitly approved, unmerged repair PR. This footage does not claim a fully deployed Sprite-hosted coordinator.”

## Before the actual hackathon submission

The official event page requires the agent to run on a Sprite and use at least one Sprites connector. It explicitly permits bringing a model subscription and includes Codex among the installed coding agents. Using subscription-authenticated Codex is therefore compatible with the event's stated model-access approach, but describing a local run does not replace the Sprite-hosting requirement.

Before marking the entry ready, finish the coordinator deployment and Linux browser/runtime validation, establish its authorized model access, and record the actual hosted run. Public source publication, the social post and the competition form remain user-approved actions. Update the setup description to match what was actually deployed; retain this local rehearsal as labelled backup footage.

Official rules checked December 26, 2026: https://fly.io/hackmas/.

The recorded walkthrough predates the Fixduel rename and retains the former Proof name. The recording and its disclosure remain historical evidence.
