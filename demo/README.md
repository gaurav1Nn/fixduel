# Fixduel recordings

For Hack-mas, start with the [judge walkthrough](judges/local-repository-walkthrough.mp4), [captions](judges/local-repository-walkthrough.vtt) and [timing metadata](judges/local-repository-walkthrough.json). See the [submission guide](../submission/README.md) for the scene list. Re-record with `npm run demo:judges` after building on the machine with the original validated pricing rehearsal. The public demo at `/demo` works without that private database.

## Earlier local Codex rehearsals

The earlier local recording is `local-repository-walkthrough.mp4`, with a WebM original, WebVTT captions and JSON source/scene metadata. It shows genuine saved local Codex pricing repairs in the expanded repository workflow. Both strategies passed the fixed eight-scenario suite and produced the same two-file patch. It is a silent replay, with no new model calls or external writes during recording. See `docs/LOCAL-IMPROVEMENTS-DELIVERY.md` in the project root for the current result and reproduction commands.

The older recording described below remains a separate historical booking/GitHub walkthrough.

Open proof-local-codex-rehearsal.mp4. It is a 90.56-second silent recording with visible explanatory captions. An optional SRT transcript is included.

This walkthrough replays genuine completed repair and approved GitHub publication results. It does not show a newly generated live repair. No new model calls or GitHub writes were made while recording; the account connection check was read-only.

Development uses the existing ChatGPT-authenticated local Codex CLI. Separate OpenAI API credits are not used in this mode; account limits apply.

The final hackathon entry still needs the agent hosted on a Fly.io Sprite and a connector. The live GitHub connector and cloud worker lifecycle were verified separately. Public coordinator deployment remains pending.
