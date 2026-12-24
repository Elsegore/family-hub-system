# Family Hub System

One project, three apps, one shared database:

```
family-hub-system/
  parent-app/       Android app for BOTH parents (TJ + wife, full control)
  clara-app/        Clara's Chore Stars Android app (stars only, no dollars)
  roku-hub/         Roku TV channel — display-only family hub
  shared/           Theme, seed data, star/chore logic used by both phone apps
  firebase/         Firestore data model + security rules (2 parents + kid + TV)
  calendar-worker/  Cloudflare Worker: Google secret iCal -> JSON (read-only)
  docs/  tests/  tools/
```

Approved look: mint/cream, dark green, white rounded cards, pink icon chips,
red accents, bottom nav **Home · Chores · Calendar · Stars · Rewards · TV · Family**
(Avatars lives inside Rewards). Custom backgrounds and theme changes in the
parent app apply **everywhere** — parent app, Clara app, and TV.
Device control (TV power/volume, bulbs, AC) is **not** included for now.

## Step 1 — Try the demo (no setup, works right now)

Open the project folder in VS Code, then serve the folder and open the apps:

```
npx serve .
```
Then in a browser:
- Parent app: `http://localhost:3000/parent-app/`
- Clara app:  `http://localhost:3000/clara-app/`

Demo mode saves to the browser's localStorage. Open both apps in two tabs:
submit a chore as Clara, approve it as a parent, change the theme in
Parent → Family, and watch Clara's tab repaint. Parent → Family also has a
demo switcher so you can act as Mom and confirm both parents can do everything.

Run the logic tests anytime: `node tests/core.test.js`

## Step 2 — Firebase (live sync between phones + TV)

`shared/firebase-config.js` starts with `DEMO_MODE: true` (localStorage demo).
When you're ready for live sync:

1. console.firebase.google.com → Add project (free Spark plan, no card).
2. Add a **Web app** and paste its config into `shared/firebase-config.js`
   (replace the `PASTE_ME` values). Set `FAMILY_ID` to the doc id you want
   under `families/` (e.g. `mcvay`), then set `DEMO_MODE: false`.
3. Authentication → enable **Email/Password**. Create accounts for TJ, wife,
   Clara (and later a read-only TV account). Open each account and copy its
   **UID**.
4. Firestore Database → create. Paste `firebase/firestore.rules` into Rules
   and publish.
5. Create `families/{FAMILY_ID}/members/{UID}` docs per
   `firebase/DATA-MODEL.md` — the **document ID is that account's Auth UID**,
   fields `{ name, role, avatar }`. Roles: `parent` for TJ and wife, `kid` for
   Clara, `tv` for the TV account.
6. Optional: create the doc `families/{FAMILY_ID}` with `{ name: "McVay" }`.
7. Serve the folder (`npx serve .`) and open both apps:
   - First parent sign-in: the Parent app automatically loads starter
     theme/hub/chores/rewards/Clara profile into Firestore **once**, only if
     `state/theme` is missing and there are no chores or rewards yet. (There
     is also a "Load starter data" button in Parent → Family.)
   - Sign in as TJ in one browser, Mom in a second browser, and Clara in the
     Clara app. A kid account can't use the Parent app; a parent account can't
     use the Clara app.
   - **Test:** Clara taps I DID IT → both parents see it without refresh →
     either parent approves → stars update in all apps. Parent → Family theme
     change repaints Clara's app within seconds.
8. Run `node tests/core.test.js` and `node tests/firebase.test.js` anytime.

## Auto-update (Firebase Hosting, free)

The Android shells load the web apps from Firebase Hosting, so **web edits
**apply on the next app open/resume with no reinstall:

- Live web URLs: `https://family-hub-f1b11.web.app/parent/` and
  `https://family-hub-f1b11.web.app/clara/` (deploy with `node tools/deploy-web.js`).
- Each shell's `capacitor.config.json` sets `server.url` to its hosted URL.
- After any change to `parent-app/`, `clara-app/` or `shared/` passes tests,
  run `node tools/deploy-web.js` (or leave `node tools/watch-web.js`
  running for manual edits).
- Web apps also reload automatically when you return to the app after a new
  deploy (`dist/web/version.json` check, `shared/updater.js`).
- Native shell changes (manifest/plugins/Java/icons) are built with
  `node tools/release-apk.js` → APKs go to `dist/updates/` and are
  published to a public GitHub release; phones see an "Update available"
  banner and install with one tap (SHA-256 verified).

`firebase login` is needed once on your PC (`npx firebase-tools login`), or
complete the browser flow and paste the code. Only `dist/web/` is hosted;
nothing secret lives there.

## Step 3 — Android apps (Capacitor)

Prebuilt debug APKs are in `dist/` (ready to sideload):
- `dist/FamilyHubParent-debug.apk` — install on **both parents' phones**
- `dist/ChoreStars-debug.apk` — install on **Clara's phone**

The APKs are debug-signed with the local debug key, so they install over the
existing apps. The shells load the hosted web apps from Firebase Hosting
(see “Auto-update” above), so web changes reach the phones automatically.
Native shell changes need a rebuilt APK (install manually).

**Important:** the apps embed `shared/firebase-config.js` **at build time**.
The APKs in `dist/` are built with `DEMO_MODE: true` (local demo data, no
sign-in). For live sync between phones (Step 2 test), set `DEMO_MODE: false`
and paste your Firebase config in `shared/firebase-config.js`, then rebuild:

```
node tools/build-apks.js            # builds both APKs into dist/
# or one app: cd parent-app && npm run apk   (same for clara-app)
```

Requirements for rebuilding: Node 18+, JDK 17/21, and Android SDK platform 34
+ build-tools 34.0.0 (Android Studio or the SDK command-line tools). The build
script works in a local temp folder (so Google Drive/synced folders don't
break npm/Gradle), auto-detects Android Studio's SDK at
`%LOCALAPPDATA%\Android\Sdk`, and copies the APK into `dist/`.

What's in the Android projects (`parent-app/android/`, `clara-app/android/`):
- **Icons:** monster + gold star art (green for Parent, pink for Clara) as
  adaptive, round, and legacy launcher icons.
- **Splash screens:** mint gradient with the monster/star logo and app name,
  for portrait/landscape densities plus the Android 12+ splash icon.
  Regenerate art after edits with `python tools/make-android-assets.py`
  (needs Pillow), then rebuild.
- **Gesture bar:** bottom nav uses `env(safe-area-inset-bottom)` and the native
  theme keeps the navigation bar white, so the nav sits clear of the gesture
  bar. The 7 parent tabs shrink to fit narrow phones.
- Always-light native theme (phone dark mode won't turn the app dark), and
  `adjustResize` so the keyboard doesn't cover login fields.
- Web-only folder for Capacitor: `node tools/build-www.js parent-app` (or
  `bash tools/build-www.sh parent-app`) builds `parent-app/www`; `webDir` in
  `capacitor.config.json` is `www`.

Install on a phone: transfer the APK (or `adb install -r dist/...apk`), tap it,
and allow "Install unknown apps" when prompted. Debug-signed, Android 5.1+
(minSdk 22, targetSdk 34).

**Test on phones (live config required):**
1. Build with `DEMO_MODE: false` + your Firebase config, then install the
   parent APK on TJ's and Mom's phones and the Clara APK on Clara's phone.
2. Sign in as TJ, Mom, and Clara. (Demo-mode APKs skip login and save only on
   that phone, so phones won't sync — that's expected.)
3. Clara taps **I DID IT** on a chore → both parent phones show it without
   refresh → **Mom approves** with stars → Clara's stars and TJ's Stars tab
   update within seconds.
4. Parent → Family → change the theme → Clara's app repaints within seconds.
   Also confirm the splash/icon look right and the bottom nav clears the
   gesture bar.

## Step 4 — Calendar (Google, read-only)

Calendar is read-only Google iCal through the Cloudflare Worker in
`calendar-worker/`. The secret iCal link lives **only** in the Worker secret
`SECRET_ICAL_URL` — never in app code, config, screenshots, or chat. The
Worker expands RRULE recurring events for the next 30 days and returns JSON
to both apps and the TV hub JSON.

1. Google Calendar → Settings → your calendar → Integrate calendar →
   copy **Secret address in iCal format**. Treat it like a password.
2. In `calendar-worker/wrangler.toml` under `[vars]`, set
   `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY`, and `FAMILY_ID` to the same
   values as `shared/firebase-config.js` (Firebase web config is public, not
   a secret; security is `firestore.rules`). Then deploy `calendar-worker/`
   to Cloudflare (free plan), from that folder:
   ```
   cd calendar-worker
   npx wrangler login        # opens the browser, one time
   npx wrangler deploy       # note https://family-calendar.<you>.workers.dev
   npx wrangler secret put SECRET_ICAL_URL   # paste the secret iCal link at the prompt
   ```
   (Or `npm run deploy` and `npm run secret`.) Optional: set `DISPLAY_TZ`
   under `[vars]` in `wrangler.toml` if your feed has no `X-WR-TIMEZONE`.
   More detail: `calendar-worker/README.md`.
3. Put the Worker URL in `shared/firebase-config.js` as
   `CALENDAR_WORKER_URL: 'https://family-calendar.YOURNAME.workers.dev'`.
   Both apps fetch it at runtime; rebuild the APKs after changing it
   (`node tools/build-apks.js`) since config is bundled at build time.
4. **TV hub live data (`GET /hub.json`):** no file hosting needed. When the
   parent app is live (`DEMO_MODE: false`), every theme/hub/chores/stars/
   shopping change publishes a TV-safe snapshot to Firestore
   `families/{FAMILY_ID}/state/tv` (debounced; whitelisted display fields
   only — never dollar values, rewards, members, or secrets). Make sure
   `firebase/firestore.rules` is published (Step 2.4) so `state/tv` is
   public-read / parent-write. The Worker's `/hub.json` reads that doc via
   the Firestore REST API with the `[vars]` above, re-sanitizes it, merges
   fresh calendar lines, and returns it with a 30 s cache. If Firestore
   isn't configured yet or the parent app hasn't published, `/hub.json`
   serves the built-in starter snapshot + live calendar. Point Roku
   `DATA_URL` at `https://family-calendar.YOURNAME.workers.dev/hub.json`
   (Step 5). `/hub.json` is public display-only data — keep private info
   out of hub notes and use public photo links.
   - Optional offline preview/backup: `node tools/build-hub-json.js` still
     writes a static `dist/hub.json` (needs `CALENDAR_WORKER_URL`, or pass
     `--demo`); live TV does not use that file.
5. Local checks: `node tests/calendar.test.mjs` and `node tests/hub.test.mjs`
   (RRULE expansion, Worker `/` and `/hub.json` handlers with mocked Google
   + Firestore fetches, sanitizer, calendar client, hub JSON — no network
   needed). `npx wrangler dev` runs the Worker locally (put
   `SECRET_ICAL_URL=...` in `calendar-worker/.dev.vars` for local only;
   never commit that file). Opening the deployed Worker URL `/` should show
   `{"events":[...],"count":...,"windowDays":30,...}`; `/hub.json` should
   show `{"version":1,"source":"default"|"firestore",...}`.
6. **Test with Google Calendar:** add a one-time test event and a weekly
   recurring event. Within 15 minutes (Worker cache 60 s, apps refresh every
   5 minutes or tap **Refresh**) they appear in Parent → Calendar, Clara →
   Calendar, and on TV via `/hub.json` within a minute (Worker cache 30 s +
   Roku poll 60 s). Weekly events show once a week across the next 30 days.
   Calendar stays read-only: there are no add/edit buttons in the apps and
   the Worker only GETs from Google.

## Step 5 — Roku hub

1. On the Roku: Home ×3, Up ×2, Right, Left, Right, Left, Right →
   enable developer mode, set a password, note the TV's IP address.
2. In `roku-hub/components/HubScene.brs`, set:
   ```
   const DATA_URL = "https://family-calendar.YOURNAME.workers.dev/hub.json"
   ```
   (your Worker URL from Step 4 plus `/hub.json`; leave it `""` to show the
   built-in demo data). This URL is public display data only — never put the
   secret iCal link or private info in the Roku zip / hub notes.
3. Zip the **contents** of `roku-hub/` (manifest at zip top level).
4. Browser to `http://<roku-ip>`, log in as `rokudev`, upload the zip.
5. What the channel does: a `FetchTask` Task node fetches `DATA_URL` on
   start and every 60 s (15 s clock tick). It repaints theme colors + custom
   background image/overlay, the current page/widgets (calendar, chores,
   shopping, stars, notes), Clara's stars (never dollars), slideshow photos,
   and night dim. If the network fails it keeps the last good data and shows
   `offline` in the footer. The page is read-only — no remote/keys needed.
6. **Test on the TV (Prompt 4 checks):**
   - **Theme + page:** in Parent → Family change the theme (or in Parent →
     TV tap **Show now** on another page). Within 60 s the TV repaints with
     the new theme/background/page. Clara's star count updates the same way
     after a chore approval.
   - **Slideshow:** Parent → TV → add 2+ `https://…` photo URLs under Photo
     slideshow, set seconds per photo, tap **Send to TV**, then **Show now**
     on the Slideshow page. The TV rotates photos at that interval.
   - **Night dim:** Parent → TV → set Dim starts / Dim ends and tap **Send to
     TV**. To see it immediately, temporarily set a window that covers the
     current time (start ~1 hour ago, end ~1 hour ahead): the TV dims within
     60 s; set your real hours afterward. Night dim also applies over the
     slideshow.
   - **Offline fallback:** turn off Wi-Fi on the Roku; the last dashboard
     stays up with `offline` in the footer and recovers on the next 60 s poll.
7. If the TV shows the starter page instead of your edits: confirm Parent
   was in live mode (`DEMO_MODE: false`, signed in as a parent), that
   `firestore.rules` was published with the `state/tv` rule, and that
   `FIREBASE_PROJECT_ID` / `FIREBASE_API_KEY` / `FAMILY_ID` are set in
   `calendar-worker/wrangler.toml` and redeployed (`npx wrangler deploy`).

## Hard rules (also in AGENTS.md)

- Clara's app and the TV **never** show dollar values. 25¢/star is a
  parent-only pricing helper.
- Theme/background set in the parent app changes everywhere.
- Both parents have full control; Clara submits/requests; TV is read-only.
- Secret iCal link and family code never go in code, zips, or screenshots.
- No device control in this version.
