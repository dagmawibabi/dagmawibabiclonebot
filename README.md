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

`/start` opens a menu with buttons, so most things never need a command:

| Button | What it does |
|--------|--------------|
| 💬 Talk to the model | Shows which model you're talking to (or sends you to Settings if nothing is set up) |
| ⚙️ Settings | Your key, model and sampling settings (see [Settings](#settings-in-chat)) |
| 🆕 New chat | Forgets the conversation so far |
| 📜 Logs | The last errors in this chat |
| 🛡 Admin | The admin panel. Shown to admins, or as **Claim admin** while the bot has none and no `ADMIN_CODE` |

| Command | Who | What it does |
|---------|-----|--------------|
| `/start`, `/menu` | anyone | Opens the menu |
| `/settings` | anyone | Opens your settings (private chat only) |
| `/set <field> <value>` | anyone | Sets one of your settings in one line, e.g. `/set temperature 0.9` |
| `/cancel` | anyone | Abandons a setting the bot is waiting for |
| `/new` | anyone | Forgets the conversation so far, so the next message starts fresh |
| `/logs` | anyone | Shows the last errors in this chat |
| `/admin` | admins | Opens the admin panel (see [Admin](#admin)) |
| `/admin <code>` | once | Makes you an admin when `<code>` matches `ADMIN_CODE` |

Any other text is sent to the model. Each request carries the last 20 messages of the chat.

## Settings in chat

Everything the bot needs at runtime can be set from Telegram. Apart from `TGCLOUD` (for deploying),
`.env` is optional: its values are only
the fallback. For each setting the bot uses, in order:

1. **Yours:** what you set in ⚙️ Settings (applies to your messages, in any chat)
2. **Bot default:** what an admin set under Admin › ⚙️ Bot defaults
3. **`.env`:** the value baked in at deploy time
4. **Built-in:** temperature 0.7, max tokens 2048 (key and model have none)

| Setting | Field for `/set` | Notes |
|---------|------------------|-------|
| ScholarXIV API key | `key` | `sxv_…`. The bot deletes your message right after saving it and only ever shows it masked |
| Model | `model` | `finetune:<run id>`, a Tinker model id (`thinkingmachines/Inkling-2-Mini`), a Serving model string or a `tinker://` path. **📋 Pick from my fine-tunes** lists the key's runs as buttons |
| System prompt | `system` | Sent before every conversation |
| Temperature | `temperature` | 0 to 2 |
| Max tokens | `maxTokens` | 64 to 16384. Reasoning models think first, so leave room |
| Reasoning effort | `reasoning` | Buttons: `none` … `max` (Tinker Serving only) |

Each setting screen says what it is, shows the current value and where it came from, and waits
for your next message (or a button). **🗑 Clear** removes your value, so the next layer applies.
**🧪 Test model** sends one short message with the settings in effect and reports the reply,
the route (Serving or sampling) and the time. **♻️ Reset all** clears every value in that scope.

**Who pays:** without their own key, a user runs on the bot's key, so the owner's Tinker credits
pay. Model, max tokens and reasoning effort change what that costs, so users can only change them
after adding **their own** key, which then pays for their messages. Admins can change everything.
Anyone can change the system prompt and temperature.

Settings are stored in the bot's database, in plain text like the rest of its data. Only use
keys you're happy for the bot's admins to have access to.

## Admin

The bot keeps a permanent transcript of every exchange: who sent it (Telegram id, @username,
name), the chat (and the group's title if it came from a group), the message, and the model's
reply or the error. `/new` clears what the model remembers, but not this transcript.

**Becoming an admin:**
- With `ADMIN_CODE` in `.env`: send `/admin <ADMIN_CODE>` once in a private chat. The bot deletes
  that message and saves your account as an admin. From then on the menu shows 🛡 Admin.
- Without `ADMIN_CODE` (a bot set up from chat alone): while the bot has no admin, the menu shows
  🛡 **Claim admin**, and the first person to tap it (or send `/admin`) becomes the admin. Claim it
  right after deploying.
- Anyone else gets "Unknown command", so the panel stays hidden.

**The panel** (only opens in a private chat, never in a group):

- **People:** everyone who has texted the bot, most recent first, with their message count,
  how many replies failed, and when they were last active. 8 per page.
- **One person:** tap someone to see their messages and the model's replies, newest first,
  5 per page. Failed replies show as ⚠️ with the reason.
- **Latest messages:** the same view across everyone.
- **⚙️ Bot defaults:** the settings everyone gets unless they set their own (see above).
- **Prev / Next / Older / Newer / Refresh** buttons edit the panel in place.

**Exports:** **📤 Export all chats** (on People and Latest messages) and **📤 Export this person**
(on a person's page) send two files to your chat:

- `transcript-<who>-<time>.md`: readable, one section per chat (private chats and each group
  apart), every message with the sender, time, and the model's reply or error.
- `transcript-<who>-<time>.jsonl`: one JSON object per exchange (`id, at, chat_id, chat_type,
  chat_title, user_id, username, name, prompt, reply, error`), for spreadsheets, scripts or
  building a dataset.

Exports cover the whole history, not just the page on screen. Telegram's 50 MB file limit is the
only cap.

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

5. **Fill in `.env`.** Only `TGCLOUD` is required: the deploy scripts need it. Everything else
   can be set from Telegram instead (see [Settings in chat](#settings-in-chat)). Put it in `.env`
   when you'd rather keep it in a file:
   - `SCHOLARXIV_API_KEY` and `CLONE_MODEL`: the defaults every user gets
   - `ADMIN_CODE` (a long random string): needed if more than one person should become admin
6. **Deploy and create the database tables:**

   ```sh
   npm run deploy
   npm run migrate
   ```

7. **Make yourself admin:** open the bot and send `/start`. Tap 🛡 **Claim admin** (no
   `ADMIN_CODE` set) or send `/admin <your ADMIN_CODE>`.
8. **Configure from the chat** if you skipped it in `.env`: Admin › ⚙️ Bot defaults › add the key,
   then **Model › 📋 Pick from my fine-tunes**, then **🧪 Test model**.

### Settings (`.env`)

Settings made in chat override these (see [Settings in chat](#settings-in-chat)).

| Name | Required | What |
|------|----------|------|
| `TGCLOUD` | yes | Telegram Serverless CLI token, used by the npm scripts instead of `tgcloud login` |
| `SCHOLARXIV_API_KEY` | no | Default `sxv_…` key. Or set it in chat as a bot default |
| `CLONE_MODEL` | no | Default model: `finetune:<run id>`, or a Tinker Serving model string. Or set it in chat |
| `ADMIN_CODE` | no | Secret code for `/admin <code>`. Empty: the first person to claim admin gets it, and nobody else can join |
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
  schema.js                       tables: turns (chat memory), transcript, admins, settings, pending, stops, logs
  handlers/message.js             every incoming message
  handlers/callback_query.js      menu, settings and admin buttons
  handlers/stopped_message_generation.js   the Stop button on a streaming draft
  lib/chat.js                     commands, history, streaming drafts, transcript, button routing
  lib/menu.js                     /start menu
  lib/config.js                   settings fields and the you › bot › .env › built-in resolver
  lib/settings.js                 /settings screens, typed input, fine-tune picker, test call
  lib/model.js                    ScholarXIV / Tinker client (streaming, test call, fine-tune list)
  lib/admin.js                    /admin panel, claim, exports
  lib/ui.js                       shared HTML panel helpers
  lib/log.js                      per-chat error log for /logs
  lib/constants.js                endpoint and limits
  lib/secrets.js                  generated from .env, gitignored
scripts/                          deploy helpers (read .env, no dependencies)
docs/tgcloud-sdk.md               Telegram Serverless SDK reference
AGENTS.md                         notes for coding agents working on this repo
```

Only `.js` files under `tgcloud/` are deployed. Everything else stays local.
