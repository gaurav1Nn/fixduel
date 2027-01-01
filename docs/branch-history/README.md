# Branch integration notes

The January 2 integration merges the current dashboard, Claude/Codex repairs, branding PR and older workspace snapshot into main. Original branch commits remain reachable through merge parents.

## Compatibility

The earlier publication CLI can still supply an explicit full release manifest hash; it must match the evaluated patch, suite and destination before approval is recorded. Stale manifests are rejected before GitHub calls. Restart recovery uses the current durable resource cleanup queue. The earlier release preparation script checks reproduced race evidence using the current evaluation fields.

## Preserved test sources

The two `.test.ts.txt` files are exact copies of the former main branch tests, created during integration and retained here for review. They duplicate current coverage but include superseded implementation constants: a 12,000-character request limit, `/home/sprite/proof-fixture` instead of `/workspace`, and single-shot deletion instead of asynchronous cleanup with retries. Current tracked HTTP and platform suites cover request size limits, malformed JSON, worker service configuration, ownership and durable cleanup. These archived copies are not part of the active test suite. Original tests also remain in Git history.

The snapshot’s unconditional forwarding-header expectation is superseded by explicit trusted-proxy configuration; the current HTTP tests cover Fly/forwarded trust and rejection of untrusted headers. Main’s original domain approval, execution and cancellation tests are preserved in `tests/main-integration-domain.test.ts`. Other unique main tests and earlier browser journeys remain in place.

The former login test is retained in `main-login.test.ts.txt`. Its spoofed-header assertion remains active with the current stricter five-failure policy. Its token-redaction assertion remains unchanged and exposed the short-token redaction gap fixed during integration.
