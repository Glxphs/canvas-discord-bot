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
- A Canvas access token for your account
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
