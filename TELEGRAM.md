# Trump Telegram bot — Node.js

The sole deployed webhook is `/api/webhook`, implemented by `api/webhook.js`.
It calls the bot in `lib/telegram_node.js` and the Duck.ai transport in `lib/duck_client.js` directly.
The Telegram secret derivation and public webhook URL are unchanged; there is no need to re-register
an already configured webhook. The old Python Telegram bot and its bridge endpoints are removed
from the active branch. The separate Python CLI remains available and is not part of the webhook.

## Configuration
- `TELEGRAM_BOT_TOKEN` (Vercel secret)
- `TELEGRAM_BOT_USERNAME` (for group mentions)
- Optional Upstash REST URL and token, or KV REST URL and token, for persistent history and shared cooldown.
Never commit credentials.

## Tests
Run `npm install && npm test`. These tests use fixtures. A live provider test is separate.
The provider has previously returned HTTP 418 / ERR_BN_LIMIT; the integration cannot guarantee
access or remove provider restrictions. No other AI provider is used.
The previous independent Python news reader and agent tools have not been ported; the bot
does not claim verified current news without sources.

## Rollback
The previous production Python implementation is preserved in branch
`archive/trump-python-before-node` and in Git history.
