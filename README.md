# dagmawibabiclonebot

A Telegram bot you can chat with that answers as a fine-tuned model of Dagmawi Babi.

The model is a LoRA fine-tune trained and hosted through [ScholarXIV](https://www.scholarxiv.com)
on Thinking Machines' Tinker. The bot runs on Telegram Serverless (tgcloud), so there is no
server to keep up. Each message goes to ScholarXIV's OpenAI-compatible endpoint
(`https://www.scholarxiv.com/api/ml/finetune/v1/chat/completions`). That endpoint answers from
Tinker Serving when it's turned on for the account and the run can be served, and otherwise
from Tinker's sampling API.

In a private chat the reply streams in as a live draft: a thinking block first, then the
answer, with a Stop button. In a group the bot only answers when it's @mentioned or someone
replies to one of its messages.

## Commands

| Command | Who | What it does |
|---------|-----|--------------|
| `/start` | anyone | Says hello and explains the bot |
| `/new` | anyone | Forgets the conversation so far, so the next message starts fresh |
| `/logs` | anyone | Shows the last errors in this chat |
| `/admin` | admins | Opens the admin panel (see [Admin](#admin)) |
| `/admin <code>` | once | Makes you an admin when `<code>` matches `ADMIN_CODE` |

Any other text is sent to the model. Each request carries the last 20 messages of the chat.

## Admin

The bot keeps a permanent transcript of every exchange: who sent it (Telegram id, @username,
name), the chat (and the group's title if it came from a group), the message, and the model's
reply or the error. `/new` clears what the model remembers, but not this transcript.

**Becoming an admin:** in a private chat with the bot, send `/admin <ADMIN_CODE>` once, using
the code from your `.env`. Your Telegram account is saved as an admin, and from then on plain
`/admin` works. Delete that message afterwards if you like. Anyone who isn't an admin gets
"Unknown command", so the panel stays hidden.

**The panel** (only opens in a private chat, never in a group):

- **People:** everyone who has texted the bot, most recent first, with their message count,
  how many replies failed, and when they were last active. 8 per page.
- **One person:** tap someone to see their messages and the model's replies, newest first,
  5 per page. Failed replies show as ⚠️ with the reason.
- **Latest messages:** the same view across everyone.
- **Prev / Next / Older / Newer / Refresh** buttons edit the panel in place.

To remove an admin, delete their row from the `admins` table (for example from a temporary
endpoint, see `tgcloud/endpoints/` in the tgcloud docs).

## Setup

You need Node.js 18+, a Telegram bot, a Telegram Serverless app for that bot, and a ScholarXIV
account with a fine-tune.

1. **Create the bot** with [@BotFather](https://t.me/BotFather) and turn on Telegram
   Serverless for it. Copy the CLI access token (`app<bot id>:…`).
2. **Fine-tune a model** on ScholarXIV (Fine-tune, or the `start_finetune_run` MCP tool) and
   copy its model id, `finetune:<run id>`. Optional: turn on Tinker Serving at
   `/finetune/serving` for production capacity and `reasoning_effort`.
   Note: a run's weights expire on Tinker after its TTL (`ttlDays`). An expired run answers
   "weights are offline", so keep the TTL long enough or retrain.
3. **Create a ScholarXIV API key** (`sxv_…`) in Settings, on the same account that owns the
   run. A key from another account can't see the run.
4. **Clone and install:**

   ```sh
   git clone https://github.com/dagmawibabi/dagmawibabiclonebot
   cd dagmawibabiclonebot
   npm install
   cp .env.example .env
   ```

5. **Fill in `.env`:** `TGCLOUD`, `SCHOLARXIV_API_KEY`, `CLONE_MODEL` and `ADMIN_CODE` (a long
   random string). The other settings are optional (table below).
6. **Deploy and create the database tables:**

   ```sh
   npm run deploy
   npm run migrate
   ```

7. **Make yourself admin:** message the bot `/admin <your ADMIN_CODE>`.

### Settings (`.env`)

| Name | Required | What |
|------|----------|------|
| `TGCLOUD` | yes | Telegram Serverless CLI token, used by the npm scripts instead of `tgcloud login` |
| `SCHOLARXIV_API_KEY` | yes | `sxv_…` key the bot calls ScholarXIV with |
| `CLONE_MODEL` | yes | `finetune:<run id>`, or a Tinker Serving model string |
| `ADMIN_CODE` | for `/admin` | Secret code for `/admin <code>`. Empty disables new admins |
| `SYSTEM_PROMPT` | no | Sent as the system message. Empty by default: fine-tunes usually behave best without one |
| `TEMPERATURE` | no | Default `0.7` |
| `MAX_TOKENS` | no | Default `2048`. Raise it if a reasoning model thinks without answering |
| `REASONING_EFFORT` | no | Tinker Serving only: `none` … `max` |
| `BOT_TOKEN` | no | Not used by the code. Kept as a note |

Handlers run in a V8 isolate with no environment variables. So `npm run deploy` first writes
these settings into `tgcloud/lib/secrets.js` (gitignored), then pushes. Change `.env`, then
deploy again.

### Scripts

| Script | What it does |
|--------|--------------|
| `npm run deploy` | Writes `tgcloud/lib/secrets.js` from `.env`, then pushes the modules |
| `npm run migrate` | Applies `tgcloud/schema.js` changes to the database. Needed after schema changes; deploying never touches the database |
| `npm run status` | Shows what changed locally compared to the cloud |
| `npm run webhook` | Shows whether the bot's webhook matches the deployed handlers |
| `npm run secrets` | Only writes `tgcloud/lib/secrets.js` |

`node scripts/cloud.mjs <args>` runs any other `tgcloud` command with the token from `.env`.
For example, `node scripts/cloud.mjs run handlers/message "{…}"` runs a handler in the cloud.

## Layout

```
tgcloud/
  schema.js                       tables: turns (chat memory), transcript, admins, stops, logs
  handlers/message.js             every incoming message
  handlers/callback_query.js      admin panel buttons
  handlers/stopped_message_generation.js   the Stop button on a streaming draft
  lib/chat.js                     commands, history, streaming drafts, transcript
  lib/model.js                    ScholarXIV / Tinker client (SSE streaming, friendly errors)
  lib/admin.js                    /admin views
  lib/log.js                      per-chat error log for /logs
  lib/constants.js                endpoint and limits
  lib/secrets.js                  generated from .env, gitignored
scripts/                          deploy helpers (read .env, no dependencies)
docs/tgcloud-sdk.md               Telegram Serverless SDK reference
AGENTS.md                         notes for coding agents working on this repo
```

Only `.js` files under `tgcloud/` are deployed. Everything else stays local.
