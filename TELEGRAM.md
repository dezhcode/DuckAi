# Trump Telegram bot — Node.js

The sole deployed webhook is `/api/webhook`, implemented by `api/webhook.js`.
It calls the Telegram bot in `lib/telegram_node.js`, the local application service in `lib/ai_service.js`, then the existing engine in `lib/duck_client.js`. The application service ports the Web-Service JSON chat/draw contract, validation and model aliases. It is an in-process service, not an external URL or a public API route. The engine is shared and the existing Redis concurrency/cooldown policy is preserved. Provider challenge behavior is unchanged.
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
The reference Web-Service's Python/ASGI runtime, WebSocket, dictation and public API key portal are not reproduced. The local service accepts normalized WebP input only. Telegram image preprocessing uses reference dimensions (1568 px), WebP quality steps (85/70/55/40/30), and a 3.5 MB normalized binary cap. A 25-megapixel decoder safety cap is retained. The model catalog follows the reference aliases; AI_MODEL can configure the default. Provider proof, headers, rate limits and retry policy are not changed. Application limits: 8000 characters per message, 40 input messages, 20 saved history turns, 10 MiB image input and the reference JSON body size formula. The active engine concurrency remains one, not the reference default of three, while provider rejection remains unresolved. The previous independent Python news reader and agent tools have not been ported; the bot
does not claim verified current news without sources.

## Rollback
The previous production Python implementation is preserved in branch
`archive/trump-python-before-node` and in Git history.
