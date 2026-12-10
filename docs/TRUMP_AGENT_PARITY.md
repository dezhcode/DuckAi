# Trump Agent / Macron parity
Reference: https://github.com/Metixpro/Macron-Agent (MIT, SpectorDev). This is an independent implementation of selected concepts, not a copy of its code or a claim of full parity.

Production baseline: codex/trump-persona-grounded-news, commit 3f39cec4f05577fd1e5667010ff96cccdbdc3290. Existing Trump Telegram persona, Web-Service, images, group administration and premium emoji behavior remain unchanged.

## Implemented in this branch
- Private /agent, /settings, /memory, /teach, /learn, /tasks, /queue, /board, /search and /mode commands.
- Up to 20 explicit notes and 50 manual tasks per private Telegram user. Redis state expires 90 days after the last mutation; when Redis is unconfigured state is temporary. Task board is manual; no background execution or scheduled notification.
- Explicit note deletion and clear, task done/reopen/delete, search limited to the current bounded conversation history.
- Plan mode is an advisory response mode, not a system sandbox.
- Private context is never injected into group prompts. Existing Telegram group administration commands are not replaced.

## Parity map (remaining)
| Macron feature | Trump status |
| --- | --- |
| Telegram chat and image tools | Existing baseline |
| Private memory, task board, planning, search | Initial subset implemented |
| Full multi-thread / workspace history, skills, file manager | Pending |
| Durable queue, recurring reminders, background tasks, sub-agents | Requires durable job processor and notifications |
| Real code execution, Git, tests, files, shell, SSH, process management | Requires isolated persistent worker and owner permissions |
| Browser automation, media download, OCR, document and spreadsheet generation | Requires worker and installed dependencies |
| SQL read-only, persistent Python, OpenAPI, deploy and rollback | Requires restricted worker and credentials |
| MCP, plugins, email, calendars, messaging and storage | Requires explicit configuration and user consent |
| Security/DFIR and market tools | Requires isolated worker and separate authorized integrations |
| Model routing, local models, MoA, costs | Requires provider capabilities and configuration |
| Desktop UI, terminal UI, updater and native sandbox | Separate clients/runtime, not Vercel webhook features |

## Proposed deployment architecture
Keep the existing Telegram webhook and provider on Vercel. Add a separate authenticated worker on a Linux VM or container host for long-running tasks and tools. Use least-privilege owner IDs, per-user workspace boundaries, tool allowlists, read-only planning, explicit approval for destructive commands and external writes, bounded resource consumption, audit logs, and revocable integration credentials. Never expose shell or server capabilities to ordinary group participants. Use a durable job queue and worker-driven notifications instead of holding the webhook open. Do not store credentials in chat or memory. Keep a separate deployment preview until tests pass.
