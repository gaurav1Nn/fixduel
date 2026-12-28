# Fixduel · Hack-mas submission kit

## Short description

Fixduel is a personal AI release engineer that catches regressions on approved commits, turns failing checks into repair assignments and compares two Codex fixes against the same frozen tests. It repeats the checks on fresh copies and gives me the evidence, affected files and rollback steps before I approve a GitHub pull request.

## Start with the checkout

Two $10 items cost $30. The receipt also adds a dollar. Open the [interactive demo](http://127.0.0.1:3100/demo) after starting the app or watch the [captioned walkthrough](../demo/judges/local-repository-walkthrough.mp4). The [WebVTT track](../demo/judges/local-repository-walkthrough.vtt) and [scene metadata](../demo/judges/local-repository-walkthrough.json) accompany the recording.

| Time | What the judges see |
| --- | --- |
| 0–19 s | Compare the actual totals, seven failed checks and the two-file patch. |
| 19–40 s | A fresh local monitor catches the failure. The owner reviews an editable assignment without starting a model. |
| 40–55 s | A separate saved Codex repair passes all eight checks twice for both strategies. Both proposed the same patch. |
| 55–72 s | Inspect six release checks, impact, recovery steps and measured usage. |

The saved repair took 40.802 seconds and reported 126,348 tokens. The recorded monitor used zero. The video is a local demonstration. No model, cloud worker, publication or deployment was triggered during recording.

## Connector and platform

The **GitHub Sprites connector** supports issue intake, destination verification and approved pull requests. The coordinator can use the connector gateway without copying GitHub credentials to workers. Earlier connector verification is historical. The current build still needs the [hosted validation](../docs/PHASE-4.md#rehearsal-and-hosted-validation) before claiming a live Sprite demonstration. Browser dictation uses the browser speech provider.

## Social post draft

My $20 cart rang up at $30. I built Fixduel to catch the bug, test two Codex fixes and show me exactly what changed. Both fixes passed eight checks twice. They even wrote the same patch. Try the replay here [demo link] @flydotio #Hackmas

## Before submission

The [official Hack-mas rules](https://fly.io/hackmas/) require an agent running on a Sprite and using a Sprites connector. The event asks for a social post tagging @flydotio, code and demo links, and a short description. Submit before midnight Pacific time on January 1, 2027.

- [ ] Verify the current hosted Sprite and live GitHub connector. Retain the result.
- [ ] Review the source archive, then publish the authorized source and record its URL.
- [ ] Share an accessible demo or recording and check the link as a visitor.
- [ ] Replace the demo placeholder, publish the approved social post and save its URL.
- [ ] Submit the links and description through the official event page and retain the acknowledgement.

This kit is a draft. No post or competition entry has been sent.
