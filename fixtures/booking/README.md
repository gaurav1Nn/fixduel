# Gather booking fixture

Owned synthetic application for Proof. Run `node server.mjs` on Node24+.

The initial reservation implementation deliberately has a check-then-write race across an asynchronous boundary. Repair only booking.mjs. The server, evaluation suite and configuration are protected.

Expected behavior includes one active reservation for capacity one, idempotent replay, cross-user idempotency conflict, ownership checks, cancellation and valid counts. The external acceptance suite is held by the coordinator.
