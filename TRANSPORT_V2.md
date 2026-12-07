# Node transport

See [TELEGRAM.md](TELEGRAM.md) for the active architecture and limitations.
The sole route `api/webhook.js` calls `lib/duck_client.js` through the Node bot.
The standalone CLI is separate. The old Telegram Python runtime, bridge and legacy tests
are no longer deployed. Provider-side limits are respected; mocked tests do not establish live availability.
