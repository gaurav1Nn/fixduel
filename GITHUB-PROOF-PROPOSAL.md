# GitHub live verification proposal

Connected account: **gaurav1Nn**. Verified through the Fly.io GitHub OAuth connector on private `proof-coordinator`; no GitHub token was copied into the application or a worker.

Proposed account changes:

1. Create **gaurav1Nn/proof-booking-fixture** as a **private** repository, initialized with GitHub's README.
2. Add only the original synthetic `booking.mjs` and `server.mjs` to the default branch. Existing repositories will not be overwritten.
3. Create a repair branch and one pull request containing **the exact previously generated Candidate B patch**, freshly re-evaluated. Leave the PR unmerged.

Source candidate: `0e1fe0ef-8911-4284-86f2-e28337645328/b`.

Patch SHA-256: `dc04d30f615b7cdaf0653fd33b28d3259de24aafbd150c29cce49712b8bbcc49`.

Fresh verification: original fixture failed capacity/replay/identity; the repaired source passed all seven checks, including five overlapping booking trials. Real browser screenshots and traces were generated. No new model API calls were made.

Repair behavior: serialize SQLite reservations atomically, bind replay keys to their owner, prevent overselling and duplicate bookings, preserve cancellation ownership and return released capacity exactly once.

The main Proof application remains local. This action does not publish that application, change another repository, merge a PR, send a social post, or submit the hackathon form.
