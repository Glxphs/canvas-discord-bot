# Canvas LMS Discord Bot

A 24/7 Discord bot written in TypeScript (`discord.js` v14 + `better-sqlite3`) that watches your **Canvas LMS** courses through the Canvas REST API and posts updates to Discord as clean embeds.

It works with any Canvas instance: point `CANVAS_BASE_URL` at your school's Canvas.

---

## Features

- **Files & folders**: new files are grouped per course into one embed with full folder paths. If an instructor hides the Files tab (`403 Forbidden`), the bot finds files through course modules instead.
- **Modules**: alerts when modules or module items (pages, links, tools, files) are added.
- **Assignments & deadlines**: alerts on new assignments, due date changes and description updates, plus reminders before the deadline (default: 24 h and 6 h) if you haven't submitted.
- **Grades, class statistics & feedback**: private notification (in a private channel or by DM) when something is graded or an instructor leaves a comment, including class statistics (mean, median, high, low, quartiles) when Canvas releases them.
- **Announcements, pages & quizzes**: HTML announcements converted to Discord Markdown; new or edited pages and quizzes tracked.
- **No first-run spam**: on first launch (or a new term), existing items are silently stored in SQLite as a baseline. Only changes after that are posted.

---

## Slash Commands

| Command | Description |
| :--- | :--- |
| `/status` | Bot uptime, last poll time, active course count and Canvas API quota. |
| `/check` | Poll all active courses right now. |
| `/courses` | List discovered courses and their mute/restriction flags. |
| `/deadlines [days]` | Upcoming assignments due within `days` (default 14) with submission status. |
| `/grades [course]` | Your recorded grades and class statistics (private reply). |
| `/stat <item> [custom_score]` | Quartiles, mean, median, high/low and where your score (or a hypothetical one) falls. |
| `/recent [course]` | Most recent files and announcements. |
| `/mute <course> [muted]` | Mute or unmute a course, e.g. `/mute course:ELEC3300 muted:true`. |

---

## Setup

### 1. Requirements
- Node.js 20+ (or Docker)
- A Canvas access token for your account (see [Getting a Canvas Access Token](#getting-a-canvas-access-token))
- A Discord bot application (token + application/client ID), invited to your server with the `bot` and `applications.commands` scopes

### 2. Configure

```bash
git clone https://github.com/Glxphs/canvas-discord-bot.git
cd canvas-discord-bot
cp .env.example .env
```

Edit `.env` and fill in at least:

| Variable | Required | What it is |
| :--- | :---: | :--- |
| `CANVAS_BASE_URL` | yes | Your school's Canvas URL, e.g. `https://canvas.instructure.com` |
| `CANVAS_ACCESS_TOKEN` | yes | Your Canvas access token |
| `DISCORD_BOT_TOKEN` | yes | Your Discord bot token |
| `DISCORD_CLIENT_ID` | yes | Your Discord application ID |
| `DISCORD_CHANNEL_ID` | yes | Channel for course updates |
| `DISCORD_GUILD_ID` | no | Server ID, for instant slash command registration |
| `DISCORD_GRADES_CHANNEL_ID` | no | Private channel for grades |
| `DISCORD_GRADES_DM_USER_ID` | no | Your user ID, to get grades by DM instead |
| `POLL_INTERVAL_SECONDS` | no | Poll interval (default 180, minimum 30) |
| `DEADLINE_REMINDER_HOURS` | no | Reminder offsets, e.g. `24,6` |
| `COURSE_IGNORE_REGEX` | no | Course names to skip on discovery |
| `DB_PATH` | no | SQLite file (default `./data/canvas.db`) |
| `LOG_LEVEL` | no | `debug`, `info`, `warn` or `error` |

`.env` is listed in `.gitignore`. Keep it that way, and never commit or share your tokens.

### 3. Run

```bash
npm install
npm run build
npm start
```

For development with auto-reload: `npm run dev`. Run the tests with `npm test`.

---

## Getting a Canvas Access Token

If your school allows personal access tokens, go to **Account → Settings → Approved Integrations → + New Access Token** in Canvas and paste the generated token into `CANVAS_ACCESS_TOKEN`.

### Creating a Token via the Mobile OAuth2 Flow

If your institution has disabled manual personal access token creation, you can obtain an access token (and refresh token) through the standard OAuth2 flow used by the official Canvas mobile apps, provided your school's Canvas instance supports mobile app login.

| Field | Value |
| :--- | :--- |
| **Client ID** | `170000000000004` (iOS) or `170000000000044` (Android) |
| **Client Secret** | Retrieved in Step 1 below |
| **Callback URL** | `https://sso.canvaslms.com/canvas/login` |
| **Authorization URL** | `https://<your-canvas-domain>/login/oauth2/auth` |
| **Token URL** | `https://<your-canvas-domain>/login/oauth2/token` |

#### 1. Retrieve the mobile client credentials

Replace `<your-canvas-domain>` with your school's Canvas host (for example, `your-school.instructure.com`) and call the mobile verification endpoint with either the Android or iOS `User-Agent`:

```bash
# Android
curl --request GET \
  --url 'https://sso.canvaslms.com/api/v1/mobile_verify.json?domain=<your-canvas-domain>' \
  --header 'User-Agent: candroid/8.7.1 (291)'

# iOS
curl --request GET \
  --url 'https://sso.canvaslms.com/api/v1/mobile_verify.json?domain=<your-canvas-domain>' \
  --header 'User-Agent: iCanvas/8.8.1 (30997) iPad/iPadOS 26.4'
```

From the JSON response, copy `client_id` and `client_secret` (and check `base_url` if your school uses a different Canvas domain).

#### 2. Authorize in your browser

Open the following URL in your browser, substituting `<your-canvas-domain>` and `<client_id>`:

```text
https://<your-canvas-domain>/login/oauth2/auth?client_id=<client_id>&response_type=code&redirect_uri=https://sso.canvaslms.com/canvas/login&purpose=Canvas%20Discord%20Bot
```

- `purpose` sets the label shown under **Account → Settings → Approved Integrations** in Canvas.
- You can optionally restrict the token's permissions with a `scope` parameter (for example, `scope=url:GET` for read-only access, or a specific endpoint such as `url:GET|/api/v1/courses`). Note that scopes never grant permissions beyond your account's role, and restricting to a single path like `/api/v1/courses` does not automatically allow sub-resources like `/api/v1/courses/<id>`.

Sign in and authorize the prompt. Your browser will redirect to a URL like:

```text
https://sso.canvaslms.com/canvas/login?code=<authorization_code>
```

Copy the `<authorization_code>` value from the address bar.

#### 3. Exchange the code for an access token

Send a `POST` request to the token endpoint with your `client_id`, `client_secret`, and `<authorization_code>`:

```bash
curl --request POST \
  --url 'https://<your-canvas-domain>/login/oauth2/token' \
  --data-urlencode 'grant_type=authorization_code' \
  --data-urlencode 'client_id=<client_id>' \
  --data-urlencode 'client_secret=<client_secret>' \
  --data-urlencode 'redirect_uri=https://sso.canvaslms.com/canvas/login' \
  --data-urlencode 'code=<authorization_code>'
```

The JSON response contains an `access_token` (use this for `CANVAS_ACCESS_TOKEN` in `.env`) and a `refresh_token`.

#### 4. Verify the token

Test the token against the Canvas API:

```bash
curl --request GET \
  --url 'https://<your-canvas-domain>/api/v1/users/self' \
  --header 'Authorization: Bearer <access_token>'
```

If it returns your Canvas user profile JSON, you're ready to go.

#### Notes

- **Token lifetime & rotation**: Token expiration depends on your school's Canvas settings—in many setups mobile access tokens are long-lived, though if yours expires you can request a new one with `refresh_token` (`grant_type=refresh_token`) per the [Canvas LMS OAuth2 documentation](https://developerdocs.instructure.com/services/canvas/oauth2/file.oauth). Canvas uses **token rotation**, so minting a new access token from a refresh token invalidates the previous access token.
- **Security**: Protect your `access_token` and `refresh_token` like passwords, never commit or share them, and follow your institution's policies.

---

## Running 24/7 on a Server

### Option A: Docker Compose (x86_64 and ARM64)
```bash
docker compose up -d --build
docker compose logs -f
```

### Option B: Ubuntu `systemd` service
```bash
chmod +x deploy/install-ubuntu.sh
./deploy/install-ubuntu.sh

nano /opt/canvas-discord-bot/.env   # fill in your values
sudo systemctl restart canvas-bot
sudo journalctl -u canvas-bot -f
```

---

## Customizing

| To change... | Look in |
| :--- | :--- |
| How course names are shortened (e.g. `ELEC3300 (L1)`) | `formatCourseName` in `src/utils/formatters.ts`. It expects `DEPT1234 (Section)` style names; adjust the regexes if your school differs. |
| Embed colors, titles and layout | `src/discord/embeds.ts` |
| Slash commands | `src/discord/commands.ts` |
| What gets monitored | `src/monitors/` (one file per content type, wired together in `src/monitors/index.ts`) |
| Canvas API calls | `src/canvas/client.ts` |
| Config options | `src/config.ts` (validated with `zod`) and `.env.example` |

---

## Project Layout

```
src/
  index.ts          entry point and poll loop
  config.ts         environment variable validation
  canvas/           Canvas API client and types
  db/               SQLite state store
  discord/          bot, slash commands, embeds
  monitors/         change detection per content type
  utils/            formatting, logging, statistics
tests/              node:test test suite
deploy/             systemd service + Ubuntu installer
```

## License

MIT, see [LICENSE](LICENSE).
