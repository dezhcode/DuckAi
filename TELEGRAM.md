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

## Optional group assistant (4.2.0)
Admin-only /groupai on enables analysis after a notice in that group; /groupai off disables it, /groupai status shows settings, /groupai rules TEXT sets guidance, and /groupai warn (reply to a message) sends a human-authorized reminder. Settings expire in 30 days. Five ordinary non-addressed human text/caption messages per group topic are buffered in Redis with a five-minute idle TTL. Direct mentions/replies and commands keep their separate routing, not counted in this batch. Group messages are lightly redacted; sender IDs and Telegram message IDs are not sent to the AI. Batches are atomically consumed, dropped if the shared provider is busy or restricted, and never retried. Only a strict validated decision targeting the current batch can cause an automated reply; at most one proactive reply per group per minute. No automatic bans, mutes or deletions. Privacy mode must be disabled or the bot must otherwise receive group messages. The external service may have its own retention policy. Admin permissions should be set appropriately. No changes to the AI endpoint or credentials.

Version 4.2.1: /groupai status includes current topic buffer count, privacy and membership status and last diagnostic outcome. /groupai test runs a synthetic five-message example without sending group content. /groupai mode social permits useful friendly participation while /groupai mode balanced retains the conservative default. Diagnostics store only outcome and timestamp for an hour, no message text.

## Trump personal agent (4.3.0)

The owner can open the workspace with `/agent` in Telegram private chat. The existing
`TELEGRAM_ADMIN_ID` is used by default. Set `TRUMP_AGENT_OWNER_IDS` to an explicit
comma-separated allowlist to override it. Personal commands, files, notes, and
queued jobs are scoped to those users' private chats. The group admin panel uses
its existing Telegram permissions.

| Commands | What they do |
| --- | --- |
| `/settings`, `/language`, `/mode`, `/moa` | Change response language, detail and optional two-model comparison with synthesis through the configured AI service |
| `/memory add TEXT`, `/teach TEXT`, `/learn` | Save and remove notes and lessons used in private prompts |
| `/new`, `/search QUERY`, `/resume ID`, `/clear` | Start a thread, search and restore past threads, or erase the active thread |
| `/files add`, `/files get ID`, `/files read ID`, `/files compare A B` | Save a document by replying to it, retrieve it, preview UTF-8 text or download a textual diff |
| `/doc FORMAT TEXT` | Export provided text, a replied-to message or the last answer as PDF, Word, Excel, PowerPoint, Markdown, CSV or plain text |
| `/queue TEXT`, `/approve ID`, `/tasks run ID`, `/cancel ID` | Queue, approve, run and stop delivery of a task. Use a prefix such as `/queue pdf: TEXT` to return a file |
| `/tasks show ID`, `/tasks retry ID`, `/board`, `/dashboard` | View outcomes, retry failed tasks, or see status in Telegram and an HTML report |
| `/reminders add YYYY-MM-DD HH:mm TEXT`, `/tasks schedule ID YYYY-MM-DD HH:mm` | Schedule a reminder or an approved task, using Tehran time and Gregorian dates |
| `/repo OWNER/NAME`, `/me`, `/id`, `/update` | Public GitHub repository and latest-release summary, usage, Telegram ID and deployed revision |

Excel expects CSV input. In PowerPoint input, separate slides with a line containing
`---`. Reminders accept `daily` or `weekly` immediately before the reminder text.
New tasks normally require approval. `/yolo on` suspends approval for new tasks
for 30 minutes and `/yolo off` restores it. Task cancellation suppresses delivery
of a result, even if the upstream provider is still processing the request.

The production scheduler calls `POST /api/agent-worker` every five minutes with
`{"event":"trump-agent-tick"}`. Configure `AGENT_WORKER_URL` to the exact scheduler
URL plus `QSTASH_CURRENT_SIGNING_KEY` and `QSTASH_NEXT_SIGNING_KEY` for signature
verification. The endpoint also accepts authenticated requests using
`AGENT_WORKER_SECRET` or `CRON_SECRET`. Scheduling requires Redis. Workspace data
is bounded and expires after 90 days of inactivity. The workspace uses the same
AI service and model catalog as the rest of the Telegram bot.

The implementation covers Telegram workflows. The Macron desktop, local provider
studio, SSH and process tools, plug-in ecosystem, external accounts, and full
forensics and market integrations require their own services or runtimes.

## Trump tools and workspaces (4.4.0)

Send `/tools` in the owner's private chat for documents, data, web research,
market tools, defensive report inspection, and account integrations. Use
`/console` for a single-use web or terminal login and `/watch` for price alerts.
[Macron feature coverage, usage and optional settings](docs/macron-transfer.md).
