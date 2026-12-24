# calendar-worker — Google Calendar → JSON (read-only)

Cloudflare Worker that fetches your **secret** Google Calendar iCal feed and
returns JSON for the Parent app, Clara app, and TV hub JSON.

- **Read-only:** only GETs the iCal URL; never writes to Google Calendar.
- **Secret stays in Cloudflare:** `SECRET_ICAL_URL` is a Worker secret, never
  in this repo, the apps, screenshots, or chat.
- **Recurring events:** expands `RRULE` (DAILY / WEEKLY / MONTHLY / YEARLY,
  `INTERVAL`, `COUNT`, `UNTIL`, `BYDAY` incl. ordinals, `BYMONTHDAY`,
  `BYMONTH`, `BYSETPOS`, `WKST`) plus `EXDATE`, `RDATE`, and
  `RECURRENCE-ID` overrides/cancellations for the next **30 days**.
- **Response:** `GET /` (calendar JSON for the apps)
  `{ events: [{ id, uid, title, start, end, allDay, when, location, recurring }],
     count, fetchedAt, windowDays, timezone }`
  Timed `start`/`end` are ISO UTC; all-day `start`/`end` are `YYYY-MM-DD`
  (end exclusive). `when` is a display label like `Tue, Dec 22 · 6:00 PM`.
  Optional `?days=1..90` (default 30). Cache-Control is 60 seconds.

## TV hub (`GET /hub.json`)

The Roku channel polls `https://<worker>/hub.json` every 60 s. The Worker
reads the parent-published snapshot from Firestore
`families/{FAMILY_ID}/state/tv` (public-read doc; parents write it from the
live parent app), whitelists/clamps it again, merges live calendar lines
(`title - when`), and returns:

```
{ version: 1, generatedAt, source: "firestore"|"default", snapshotUpdatedAt,
  theme{...Roku 0xRRGGBBAA colors, backgroundImage, backgroundOverlay},
  currentPage, currentPageId, widgets[], pages[],
  calendar[], calendarCount, calendarSource, calendarUpdatedAt,
  chores[], claraStars, shopping[], photos[], slideshow{}, nightDim{},
  notes }
```

- **Never** contains dollar values, rewards, members, emails, the secret
  iCal URL, or the Firebase API key. Unknown keys are dropped; photo URLs
  must be http(s); colors must be `0xRRGGBBAA`; lists/pages/photos are capped.
- Firestore 404 / missing `[vars]` → built-in starter snapshot (`source:
  "default"`). Firestore 403 → 502 with a hint to publish `firestore.rules`.
  Calendar failure degrades to an empty calendar while the snapshot still
  serves. Cache-Control is 30 seconds; GET/HEAD/OPTIONS only.
- `/hub.json` is public display-only data — keep private info out of hub
  notes and use public photo links.

Set the `[vars]` in `wrangler.toml` (`FIREBASE_PROJECT_ID`,
`FIREBASE_API_KEY`, `FAMILY_ID`) to the values from
`shared/firebase-config.js` (web config is public, security is
`firestore.rules`) and redeploy. The snapshot itself is published by the
parent app whenever theme/hub/chores/stars/shopping change.

## Deploy (one time, from this PC)

```powershell
cd calendar-worker
npx wrangler login      # opens the browser for Cloudflare authorization
npx wrangler deploy     # prints https://family-calendar.<your-subdomain>.workers.dev
npx wrangler secret put SECRET_ICAL_URL
# paste the Google Calendar "Secret address in iCal format" at the prompt
```

Never paste the secret iCal link into chat, code, or screenshots. To rotate
it later, generate a new secret address in Google Calendar and run
`npx wrangler secret put SECRET_ICAL_URL` again.

Optional: if your feed has no `X-WR-TIMEZONE`, set `DISPLAY_TZ` in
`wrangler.toml` under `[vars]` (e.g. `"America/Chicago"`).

## Wire it up

1. Put the deployed URL in `shared/firebase-config.js`:
   `CALENDAR_WORKER_URL: 'https://family-calendar.YOURNAME.workers.dev'`
2. Rebuild the Android apps (`node tools/build-apks.js`) because config is
   bundled into the APKs.
3. Set the Roku `const DATA_URL = "https://family-calendar.YOURNAME.workers.dev/hub.json"`
   in `roku-hub/components/HubScene.brs` and sideload (README Step 5).
4. Optional offline preview/backup only: `node tools/build-hub-json.js` →
   `dist/hub.json` (live TV uses `/hub.json`, not this file).

Deploy checklist: `[vars]` filled in `wrangler.toml`, `firestore.rules`
published so `state/tv` is readable, `SECRET_ICAL_URL` set as a secret,
`npx wrangler deploy` run **after** editing `[vars]`.

## Local checks

```powershell
node tests/calendar.test.mjs          # from repo root; no network needed
node tests/hub.test.mjs               # /hub.json pipeline + Roku static checks
npx wrangler deploy --dry-run --outdir $env:TEMP\family-calendar-dry
npx wrangler dev                      # local dev; needs SECRET_ICAL_URL in .dev.vars (never commit)
```
