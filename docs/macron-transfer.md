# Trump · Macron Agent feature coverage

Reference [Metixpro/Macron-Agent at f80729c](https://github.com/Metixpro/Macron-Agent/tree/f80729c).
The Trump implementation uses the existing Telegram webhook, Redis workspace,
AI provider and scheduler. Personal tools are limited to authorized owners.

| Macron area | Trump entry point | Coverage |
| --- | --- | --- |
| Telegram, terminal, desktop | `/agent`, `/console`, `npm run agent` | Telegram, installable browser workspace and terminal client. No separate native installer. |
| Conversation history and memory | `/new`, `/search`, `/resume`, `/memory`, `/teach` | Owner history and style notes in Redis. Web threads are searchable in Telegram. Notes do not install or execute plug-ins. |
| AI provider selection, smart routing and MoA | `/models`, `/mode`, `/moa` | Existing provider catalog, short/deep response steering and optional model comparison in Telegram. Arbitrary or local provider discovery, token cost estimates and native provider studio are separate features. |
| Approval, tasks and reminders | `/queue`, `/approve`, `/tasks`, `/board`, `/dashboard`, `/reminders` | Explicit queued prompts and named tools, scheduled jobs, recurring reminders, approval and cancellation. |
| Document creation and readers | `/doc`, `/tool read`, `/tool compare`, `/tool translate` | DOCX, XLSX, PPTX, PDF and text extraction. Diff works on extracted text. Image-only pages need OCR. |
| OCR and images | `/tool ocr`, `/draw` | Existing vision and drawing backend. OCR uses the vision model and does not run the Macron OCR engine. |
| Structured data, database and plots | `/tool stats`, `/tool chart`, `/tool sqlite`, `/tool qr` | CSV statistics, linear trend, PNG chart, bounded read-only SQLite SELECT and QR. PostgreSQL/MySQL, an interactive Python kernel, and arbitrary generated code execution have no equivalent in this release. |
| Web browsing, search and academic research | `/tool web`, `/tool search`, `/tool academic`, `/tool research` | Public HTTPS page text with DNS restrictions, Wikipedia, Crossref and model synthesis over sourced metadata. JavaScript browser automation, scraping sessions, downloads using account cookies, and generic webpage watches are separate. |
| Market, stocks and notices | `/tool market`, `/tool stock`, `/watch` | TGJU quotes, TSETMC symbol lookup and selected indices, and one-time TGJU threshold alerts. Availability depends on the source. Prices use source timestamps. |
| Git, GitHub and project tools | `/repo`, `/tool connections github`, terminal `/git status`, `/git diff`, `/git log` | Public repo status/releases and optional private read-only repo listing. Terminal commands inspect the local checkout. Remote SSH, deployment rollbacks and workspace file edits are separate. |
| Defensive security and forensics | `/tool dfir TYPE` | Inspect supplied defensive output from Wazuh, Suricata, Zeek, Lynis, Trivy, Semgrep and Autopsy, plus classic PCAP metadata. No scanning or execution of these products from Telegram. |
| Speech, audio and media | `/tool speech`, `/tool transcribe` | Optional OpenAI Audio input/output. Video editing, browser-based media download, and motion generation are separate. |
| Calendar, messenger and storage connections | `/tool calendar`, `/tool connections` | ICS export, optional read-only GitHub/Gmail/Notion/Slack/Discord/Trello/Todoist/Google Calendar connections. Bale/Eitaa/Rubika/WhatsApp, external sends, and cloud storage APIs are separate. |
| Plug-ins, skills, updating | `/teach`, `/learn`, `/update` | Editable textual lessons and current Git revision. MCP and arbitrary plug-in hosting, native updater and cross-platform execution sandbox are separate. |

## Use from Telegram

- Send `/tools` for the tool list and `/tool <tool> <input>` to run one.
- For an attachment, reply to it with a tool command or put the command in the caption. For two inputs, save each with `/files add` and send `/tool compare --files ID1,ID2`.
- Use `/queue tool: qr https://example.org` and then `/approve ID` and `/tasks run ID`. Scheduled tools with attachments read stored file IDs only.
- Use `/watch list`, `/watch add usd above 100000`, or `/watch del ID`. Thresholds use toman except the global ounce, which uses USD. Alerts run on the existing five-minute schedule.
- Use `/console` for a single-use link. Open it to enter the web workspace or paste a fresh link at the `npm run agent` prompt. In a supporting browser, install the workspace from the browser menu.
- The terminal supports `/file read path/to/notes.pdf`, `/file sqlite data.sqlite | SELECT * FROM orders`, and `/file compare first.docx + second.docx`. Output files are written into its current folder and existing files are protected.
- Input files are capped at 2 MiB each, and the web API also caps the combined upload. Text from documents and webpages is treated as source content. AI-assisted translation and OCR use the existing AI backend.

## Optional connection settings

Configure scoped credentials in the deployment environment. The console and bot
return a connection status without exposing credentials. The workspace works
before any optional account is connected.

| Provider | Environment variable |
| --- | --- |
| GitHub | `TRUMP_GITHUB_TOKEN` |
| Gmail | `TRUMP_GMAIL_ACCESS_TOKEN` |
| Notion | `TRUMP_NOTION_TOKEN` |
| Slack | `TRUMP_SLACK_TOKEN` |
| Discord | `TRUMP_DISCORD_BOT_TOKEN` |
| Trello | `TRUMP_TRELLO_KEY` and `TRUMP_TRELLO_TOKEN` |
| Todoist | `TRUMP_TODOIST_TOKEN` |
| Google Calendar | `TRUMP_GOOGLE_CALENDAR_ACCESS_TOKEN` |
| OpenAI Audio | `TRUMP_AUDIO_OPENAI_KEY` |

The access-token settings accept short-lived OAuth access tokens. Their renewal
is managed by the account owner. Calendar events can be exported as ICS without
a Google account. Only opt-in workspace owners should be on the allowlist when
a shared account integration is enabled.
