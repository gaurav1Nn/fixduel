# Hack-mas submission draft

Name: Fixduel

Tagline: May the best fix win.

Source: https://github.com/gaurav1Nn/fixduel (private; reviewers need owner-granted access).

Description: Fixduel is a personal AI release engineer that reproduces a bug, generates two independent repairs, evaluates each on a clean Fly.io Sprite, and presents browser evidence and a release manifest for explicit approval. A failed AI patch stays failed. Only an evaluated patch can become a reviewable pull request.

Demo: A capacity-one booking app oversells under concurrency. The same external business suite reproduces the failure and evaluates both model-generated patches. Screenshots and traces show actual browser interactions. Approval binds source, patch, criteria, suite and destination.

Fly resources used: Sprites 2 create/exec/checkpoint/fork/services/worker URL/delete. Slot recycling supports the proposed three-resource budget. Actual cloud lifecycle and all seven repaired checks were verified.

Connector status: GitHub OAuth is connected to the private coordinator and was used live to create a user-approved private synthetic fixture and unmerged repair PR: https://github.com/gaurav1Nn/proof-booking-fixture/pull/1 . Remote patch bytes, single-file scope and retry behavior were verified. This demonstrates actual Fly GitHub connector usage. The private fixture is separate from the main application’s still-pending public source repository.

Pending fields: Approved public repository, public app URL, genuine demo recording, confirmed connector usage and social-post URL. Nothing has been submitted or posted automatically.

Social draft: “I built Fixduel for @flydotio Hack-mas: an AI release engineer that reproduces a bug, compares two repairs on clean Sprites, and requires independent test evidence before a patch can ship. Demo and code: [approved links].”

Official page: https://fly.io/hackmas/. Recorded cutoff is January 1, 2027, 23:59 PST / January 2, 2027, 13:29 IST. Recheck current rules and form fields before submission. Awards are competitive; no probability of winning is established.
