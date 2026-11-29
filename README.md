# Comment → DM for Instagram (your own ManyChat)

Someone comments a keyword on your reel → they get a public reply under their comment and a DM with your link. It runs 24/7 on Cloudflare's **free** Workers plan and uses only Meta's official **Instagram API with Instagram Login** (`graph.instagram.com`).

```
comment "send me the GUIDE"  ──►  public reply "In your DMs 🙌"          (random line, optional)
                             └─►  opening DM  [Send me the link]          (private reply, optional)
                                       │ tap  (opens Instagram's 24h window)
                                       ▼
                                  follow check  [I'm following]           (optional, asks at most twice)
                                       ▼
                                  link DM  [🔗 Get the guide] …            (1–3 tracked buttons)
                                       ▼
                                  one nudge after 60 min if nothing was opened (window still open)
DM "guide" to you  ───────────►  link DM straight away
```

## What it costs

Nothing. Everything runs on free plans and nothing needs a card on file:

| Service | Plan | Limit that matters |
|---|---|---|
| Cloudflare Workers | Free | 100,000 requests/day, 10 ms CPU per request, 50 subrequests and 50 D1 queries per request |
| Cloudflare D1 | Free | 100,000 rows written/day, 5,000,000 rows read/day, 5 GB |
| Cron Triggers | Free | 5 per account (this uses 1) |
| Meta developer app + Instagram API | Free | ~750 private replies/hour (enforced by the bot) |

On the free plan Cloudflare never bills you: if a daily limit were hit, requests would fail until 00:00 UTC. The dashboard's **Usage** tab shows how close you are. Nothing in this project needs a paid plan; the optional exact-usage feature uses Cloudflare's free analytics API.

## How it stays inside the free limits

- The webhook checks Meta's signature, answers `EVENT_RECEIVED` immediately, and does the sending afterwards in `ctx.waitUntil`. Waiting on Instagram's API is network time, which doesn't count toward the 10 ms CPU limit.
- Each invocation keeps a budget (45 of the 50 allowed subrequests and D1 queries). Work that doesn't fit is queued and the 5-minute cron picks it up.
- About 2–4 database writes per comment. Comments on posts nothing watches, seen receipts, reactions and normal DMs cost no writes.
- Usage counters are kept in memory and flushed every 20 requests or 60 seconds, so counting usage doesn't double your writes.

## Rules it follows

- **Exactly once:** every comment / keyword DM gets a unique row (`c:<comment id>` / `m:<message id>`). Meta retries and the catch-up job can't send twice. Repeated button taps are de-duplicated the same way.
- **One private reply per comment, within 7 days.** Older comments are skipped with a reason.
- **24-hour window** after a tap or a DM, minus a 10-minute safety margin. Nudges are only sent inside it.
- **~750 private replies/hour:** anything over is queued and retried by the cron. Nothing is dropped. Instagram rate-limit errors are queued the same way.
- **Ignores** your own comments and replies, echoes of its own messages, seen receipts, reactions and edits.
- **Leaves alone** comments made before an automation was switched on, so ManyChat (or you) may already have answered them.
- **No buttons?** If an account can't receive a button message, it falls back to plain text with the (tracked) link in it.
- **Tracked links:** every button goes through `/go/<token>`. The token is HMAC-signed, so clicks can't be forged and the redirect can't be used to send people to other sites.

## "Next post" automations

An automation can wait for your **next post** instead of watching one that's already up. It connects to the first post published after it was set up whose caption mentions the keyword (any post if it has no keyword). Several can wait at once; the oldest gets the first matching post. The cron checks your latest posts every 5 minutes. Trial reels may not show up in that list, so a waiting automation also connects when the first keyword comment arrives on a post nothing watches yet. It first checks that the post was published after the automation was created, so it can never grab an old post that ManyChat is running.

---

## Setup walkthrough

Do the steps in this order: you need the Worker's URL (step 2) before you can configure Meta's webhooks (step 4).

### 1. Prerequisites

- Your Instagram account must be a **Professional** account (Business or Creator): Instagram → Settings → Account type and tools.
- Node.js 18 or newer on your computer, and this repository cloned. Run `npm install` in it.

### 2. Cloudflare: free account, database, deploy

1. Sign up at <https://dash.cloudflare.com/sign-up>. It's free and doesn't ask for a card for Workers.
2. In this folder:

   ```bash
   npx wrangler login                 # opens the browser, approve access
   npx wrangler d1 create dms         # prints a database_id
   ```

3. Paste that `database_id` into `wrangler.toml` (replacing the zeros). Also fill in `OWNER_NAME` and `CONTACT_EMAIL` under `[vars]`. They appear on the privacy policy page that Meta reviews.
4. Create the tables and deploy:

   ```bash
   npx wrangler d1 migrations apply dms --remote
   npx wrangler secret put DASHBOARD_PASSWORD   # choose a long password
   npx wrangler deploy
   ```

   Wrangler prints your URL, e.g. `https://instagram-dms.<your-subdomain>.workers.dev`. The dashboard is at `/dashboard` (any username + your password).

Secrets are typed into Wrangler's prompt and stored encrypted by Cloudflare. They're never in the code, never in git and never shown on the dashboard.

### 3. Meta developer app

1. Go to <https://developers.facebook.com/apps> → **Create app**. If asked, log in and register as a developer (free).
2. Use case: **Manage messaging & content on Instagram**. App type/business portfolio: you can skip the business portfolio.
3. In the app dashboard, open the use case → **Customize** / **Permissions and features** and make sure these are added:
   - `instagram_business_manage_comments`
   - `instagram_business_manage_messages`
   (`instagram_business_basic` is added automatically.)
4. Go to **Instagram → API setup with Instagram login**. Copy the **Instagram app secret** shown there and store it:

   ```bash
   npx wrangler secret put IG_APP_SECRET
   ```

### 4. Connect your account, token and webhooks

Still on **API setup with Instagram login**:

1. **Generate access tokens → Add account.** Log in with your Instagram account and allow everything. Then click **Generate token** next to your account, copy it, and store it:

   ```bash
   npx wrangler secret put IG_ACCESS_TOKEN
   ```

   The token lasts 60 days. The bot refreshes it every 7 days on its own and keeps the refreshed copy in D1. If you ever paste a new token with `wrangler secret put`, the new one takes over automatically.
2. Open your dashboard → **Setup**. It should say *Connected as @yourname*.
3. **Configure webhooks** (back in Meta):
   - Callback URL: the **Webhook callback URL** from the Setup panel (`https://…workers.dev/api/dms/webhook`)
   - Verify token: the **Verify token** from the Setup panel
   - Click **Verify and save**, then subscribe to the fields **`comments`**, **`messages`** and **`messaging_postbacks`**.
4. Turn on the **Webhook subscription** toggle next to your account under *Generate access tokens*, or press **Subscribe my account to webhooks** on the Setup panel. Both do the same thing.

### 5. Privacy policy, data deletion, Live mode

1. **App settings → Basic**:
   - Privacy Policy URL: `https://…workers.dev/privacy`
   - User data deletion: choose *Data deletion instructions URL* → `https://…workers.dev/data-deletion`
   - Add an app icon (1024×1024) and a category if Meta asks for them.
   - Save.
2. Switch **App Mode** from *Development* to **Live** (toggle at the top of the dashboard, or **Publish**).

People can delete their data at any time by DMing your account `delete my data`. You can also delete someone's data from the Setup panel. Meta's optional deletion callback (`POST /data-deletion`) is supported too.

> **If comments from other accounts don't arrive:** some apps need **Advanced Access** for the two permissions before Meta sends webhooks about people who have no role on the app. Request it under *App Review → Permissions and features*. It's free, but Meta takes a few days. Until then, the 5-minute catch-up job still finds keyword comments on watched posts, because it reads your own posts with your own token. Button taps and keyword DMs do need webhooks.

### 6. On your phone

Instagram → **Settings** → **Messages and story replies** → **Message controls** → **Connected tools** → turn on **Allow access to messages**. Without this, Instagram blocks the DMs.

### 7. Test it

1. Pick a reel **nothing else is watching**. Never run ManyChat and this bot on the same post, or people get two DMs.
2. Create an automation (dashboard → **New automation**, or the command line below).
3. From a **second Instagram account**, comment the keyword on that reel. Within seconds you should see the public reply and the DM. The dashboard's **Activity** tab shows each step, or the reason something was skipped or failed.
4. Live logs: `npx wrangler tail`.

---

## Dashboard

`https://…workers.dev/dashboard`, password-protected.

- **Automations:** create and edit every setting, switch automations on and off, and see a funnel for each one: Comments → DMs → Taps → Links → Clicks.
- **Activity:** each comment and keyword DM, whether it was sent, skipped, queued or failed, with the reason in plain words.
- **Usage:** today's requests, rows written and rows read against the free limits, private replies in the last hour, and the last 7 days. For exact numbers (including CPU time), create a free Cloudflare API token with *Account Analytics: Read* and set `CF_API_TOKEN` and `CF_ACCOUNT_ID` as secrets.
- **Setup:** webhook URL, verify token, privacy/deletion URLs, connection status, hourly limit, and data deletion.

Only `/api/dms/webhook` (signature-checked), `/go/…` (signed links), `/privacy` and `/data-deletion` are public. Everything else needs the password.

## Command line

Put your Worker URL and password in a `.env` file (git-ignored):

```
DMS_URL=https://instagram-dms.<your-subdomain>.workers.dev
DMS_PASSWORD=<your dashboard password>
```

Then:

```bash
# wait for my next post, keyword "guide"
npm run dms:next -- --keyword guide --link "Get the guide=https://example.com/guide" --message "Here you go 👇"

# options
--direct            no opening DM: the private reply is the link message itself (no follow check, no nudge)
--follow            ask people to follow first
--no-reply          no public reply under the comment
--nudge <minutes>   follow-up if no link opened (default 60, 0 = off)
--post <url|id>     watch a post that's already up instead of the next one
--link "Text=URL"   repeat up to 3 times (button text max 20 characters)
--keyword a,b       several keywords; multi-word keywords match as a phrase
--list              show automations and their funnels
--delete <id>       delete one
--on <id> / --off <id>
```

## Dry run (test everything without sending anything)

```bash
cp .dev.vars.example .dev.vars
npm run simulate
```

This starts a local Worker with `DMS_DRY_RUN=1` and a fresh local database. It fires **signed** fake Meta webhooks through every step: comment, retry, no-keyword, own comment, a comment from before the automation was switched on, the tap, the follow check twice, the link, a click, forged links and signatures, keyword DMs, the hourly limit queue, the nudge, a next-post automation made with the CLI, a trial reel, the no-buttons fallback, catch-up, the closed 24-hour window and data deletion. It checks each result. Would-be messages go to an outbox table instead of Instagram. The transcript is saved to `outbox/dry-run.md`.

To click around the dashboard in dry-run mode: `npm run db:local && npm run dev:dry`, then open <http://localhost:8787/dashboard>.

Unit tests: `npm test`. Type check: `npm run typecheck`.

## Files

| Path | What |
|---|---|
| `src/index.ts` | Routes: webhook, `/go/`, dashboard API, cron endpoint, auth |
| `src/flow.ts` | The comment → reply → DM → tap → follow → link flow |
| `src/cron.ts` | Every 5 min: token refresh, next-post connection, nudges, retries, catch-up, pruning |
| `src/graph.ts` | Instagram API client (+ the dry-run fake) |
| `src/webhook.ts` | Parses Meta's payloads, drops receipts/reactions/edits/echoes |
| `src/match.ts` | Case-insensitive whole-word / phrase keyword matching |
| `src/links.ts` | HMAC-signed click-tracking tokens |
| `src/dashboard.ts` | The dashboard page |
| `src/pages.ts` | Privacy policy and data-deletion pages |
| `migrations/` | D1 schema |
| `scripts/dms.mjs` | Command line |
| `scripts/simulate.mjs` | Dry-run simulator |
