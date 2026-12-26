# Real personal-project repair

Source: [gaurav1Nn/currencyconverter](https://github.com/gaurav1Nn/currencyconverter), commit `e3524c015e06bf9840ff9f15a19086d2b300a0ae`.

The original project built successfully but passed only **1/8 functional checks**. Candidate A is an actual Codex-generated two-file proposal. It passed **8/8**, then **8/8 again in a fresh source copy**. An additional browser preview confirmed that a controlled 10 USD conversion at an INR rate of 83 returns 830 instead of 0.

| Case | Original | Candidate A | Independent repeat |
|---|---|---|---|
| Selectors contain currency codes rather than hook metadata | Fail | Pass | Pass |
| USD conversions use the supplied rate for different amounts | Fail | Pass | Pass |
| Changing the source currency recalculates using that base | Fail | Pass | Pass |
| The data hook loads the requested USD rate table | Pass | Pass | Pass |
| The data hook fetches EUR rates when its input changes | Fail | Pass | Pass |
| A non-success HTTP response produces an error state | Fail | Pass | Pass |
| A successful retry clears an earlier request error | Fail | Pass | Pass |
| A late previous response cannot overwrite the latest currency | Fail | Pass | Pass |

## Inspect the evidence

- [Exact verified patch](candidate-a.patch)
- [Selected execution results and immutable hashes](result.json)
- [Before screenshot](before.png) / [after screenshot](after.png)
- [Recorded acceptance test](recorded-suite/accept.mjs) and [syntax/build checks](recorded-suite/checks.mjs)

The patch changes only `src/App.jsx` and `src/hooks/usecurrencyinfo.js`: correct import casing, consume the hook's rate table, request the selected base, reject HTTP failures, reset retry errors and ignore old responses after currency changes. The patch digest equals its independently evaluated digest in `result.json`.

The recorded suite is retained verbatim so its contents can be compared with the recorded suite digest. It includes absolute dependency/browser paths from the test host and must be configured for another machine. It is evidence of the recorded run, not an immediately portable install script. The JavaScript stage checks syntax and exact-case imports; it does not claim full semantic TypeScript coverage.

## Rejected strategy and usage

Candidate B's first diff was malformed. Its retry exceeded the shared reported-usage ceiling and was rejected before applying or evaluating it. Total reported usage was **272335 tokens** across three calls. The 200000-token ceiling is checked after a call reports consumption, so the last call overshot; further calls stopped. Candidate A used 115620 tokens and remained verified. These were real Codex CLI calls through the existing subscription login; no API key was committed or used for this run.

## Scope

Exchange rates were controlled test responses, not live market data. The original repository was not modified and no PR was opened. The original dated provider endpoint is retained; current provider freshness and production FX correctness were not assessed. Preventing calculations against previous rates while a replacement request is loading remains a follow-up. This verifies the listed scenarios rather than every application behavior.

The first launch attempt stopped inconclusive because the isolated HOME did not contain Chromium; it used no model tokens. The successful run explicitly located the installed browser. Clean Fanatics was not tested or changed.
