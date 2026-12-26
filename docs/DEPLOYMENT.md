# Deployment

The complete build does not require a supplied API key. Hosted generation needs the user's key and selected model. Public release and external GitHub writes remain approval steps.

The private coordinator `proof-coordinator` exists in `personal` (slug `gaurav-nilawar`), at https://proof-coordinator-camlx.sprites.app. The full app has not been publicly deployed there. The account had a Free trial, no card and $1 welcome credit when checked. Recheck balance before further tests; do not purchase or upgrade without approval.

1. When the user is ready, configure `OPENAI_API_KEY`, an accessible `PROOF_MODEL` and `PROOF_AGENT=openai` privately. A Codex cloud sign-in is unnecessary.
2. Build/install on the Linux coordinator or build the Dockerfile for its architecture. Install Chromium and Linux dependencies. macOS dependencies are not a Linux deployment artifact.
3. Set `PROOF_BACKEND=sprites`, coordinator-only platform authentication, persistent `PROOF_DATA_DIR`, random `PROOF_OWNER_TOKEN` and exact HTTPS `PROOF_ORIGIN`. Never fork the credentialed coordinator.
4. Register its `http` service on port 8080 using the standalone `node server.js` command, `HOSTNAME=0.0.0.0`, `PORT=8080`. Persist the data directory.
5. Complete a genuine repair privately, inspect evidence and check resource cleanup.
6. Connect GitHub through Fly's dashboard and grant only the coordinator access. Configure a dedicated fixture repository and create a new run after setting its frozen destination.
7. With explicit approval, publish a real PR against that fixture. No auto-merge.
8. With user approval, make the demo public. Verify public visitors cannot create jobs or publish.

`scripts/package.mjs` packages static assets and the fixture while excluding credentials and runtime data. This application uses one coordinator process and a local SQLite database. Docker execution remains unverified locally; the standalone production server is verified by browser tests.
