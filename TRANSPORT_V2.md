# Duck.ai transport V2 (experimental)

This branch keeps the Telegram bot and its Trump entertainment persona intact, but replaces the
previous Node Duck.ai transport with a smaller, separately testable implementation.

## Design

- `api/duck_transport.js` validates the internal Telegram bridge signature and invokes `api/duck_client_v2.js`.
- `api/duck_client_v2.js` performs bootstrap, challenge, and chat requests from the same
  network route; it serializes access to per-instance session state.
- It handles Duck.ai SSE text, tool, vision and image events in the previous bridge format.
- It retains upstream HTTP status and `ERR_*` error type, and honors `Retry-After`.
- A detected `ERR_BN_LIMIT` activates an in-process cooldown. The Python Telegram layer also
  uses the existing Upstash/Redis cooldown to coordinate requests across serverless instances.
- No other AI provider is used. It neither rotates identities/IPs nor retries requests while
  Duck.ai indicates a provider restriction.

## Tests

`npm install && npm test` runs offline mocked transport tests (8 passing on GitHub Actions).
`python -m unittest discover -s tests -v` runs the existing Telegram and persona tests,
which currently have legacy expectation failures; see CI before any production merge.

A one-time GitHub-hosted live smoke test on **2026-12-07** returned
`HTTP 418 / ERR_BN_LIMIT`. This was a real rejection from Duck.ai, not a local test fixture.
The live test is not run on normal pushes, and the script `tests/live_duck_smoke.js` makes
at most one chat request when explicitly invoked.

## Deployment

- Vercel preview from this branch has reached `READY`; production has **not** been changed.
- No guaranteed availability is possible against Duck.ai provider-side limits.
- Optional `DUCK_PROXY` expects an **authorized, working HTTP/HTTPS proxy** endpoint, configured
  through Vercel encrypted environment variables. A VLESS/VMess/Trojan URI is not an HTTP proxy
  and cannot be passed directly.
- Do not commit credentials, Telegram bot tokens, or proxy URIs to the repository.
- Respect Duck.ai restrictions and accepted use policies; changing code or network location does
  not grant permission to evade provider limits.

## Remaining work

1. Reconcile older Python tests with intentionally persistent conversation/session behavior.
2. Run an end-to-end text and image test on a network that is permitted to access Duck.ai.
3. Review payload-size restrictions for large generated images on Vercel functions.
4. Merge the reviewed PR only after tests and live connectivity are acceptable.
