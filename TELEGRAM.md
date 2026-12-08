# Trump Telegram bot — Web-Service API

The deployed webhook is /api/webhook. It sends authenticated HTTPS JSON requests to the configured existing Web-Service API, using the same API contract as Obour. Chat uses POST /api/chat with prompt, messages, model and optional image_base64. Drawing uses POST /api/draw. There is no direct Duck.ai request path, browser challenge solver or provider fallback in the deployed Telegram bot.

## Vercel production settings
- TELEGRAM_BOT_TOKEN: existing secret.
- AI_BASE_URL: defaults to https://asotaasgo.com, the default found in Obour source. Verify this is the intended authorized service.
- AI_API_KEY: separately issued authorized service key; required. Never commit or share it in chat.
- AI_TIMEOUT: 38 seconds by default.
- AI_MODEL: optional default model.
- Existing Redis variables: persistent conversation and cooldown.

No outbound requests are attempted without a valid local configuration. Upstream rejections and Retry-After are respected. The service operator controls the model provider; this client does not verify its live identity. /api/webhook GET returns configuration status only, not service reachability. Existing Telegram webhook address and secret are unchanged. The separate historical CLI is not used by the bot.

## Tests
npm install && npm test. Tests use mock responses, not live credentials. A live answer must be verified separately after configuration.

## Group activation and persona v2
The bot responds to standalone Persian/English Trump names, its own username mention, replies to its own bot ID, and supported commands. Private chats continue to respond to ordinary messages. Bot-authored messages and commands for other bots are ignored. Replies preserve the original message and topic. To receive ordinary keyword messages, disable privacy mode for this bot with BotFather /setprivacy and re-add the bot if required. Group members should be informed of automated keyword processing and the external AI service. The new persona is maintained in lib/trump_persona.js. No connection settings changed.
