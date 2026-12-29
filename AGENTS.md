# AGENTS.md — read this first (opencode)

Family Hub System: parent Android app (2 parents), Clara chore Android app,
Roku TV display hub, Firebase sync, Google Calendar read-only via worker.
Web apps are HTML/CSS/JS, Capacitor-ready. Demo mode = localStorage seed data.

## Hard rules — do not break
1. **No dollar values for Clara or TV.** Stars only. The 25¢/star conversion
   (`starValueDollars` in shared/core.js) is parent-app-private pricing help.
   Never render it in clara-app/ or roku-hub/, never store it in Firestore.
2. **Theme changes everywhere.** Theme + custom background live in one theme
   document (demo: state.theme; Firebase: families/{id}/state/theme).
   Parent app writes it; Clara app and Roku listen and repaint via CSS
   variables (shared/theme.css + applyTheme) / theme colors in hub JSON.
3. **Two parents, both full control.** Roles: parent (TJ), parent (wife),
   kid (Clara), tv (read-only). Approvals, rewards, theme, TV layout:
   either parent. Clara submits chores and requests rewards only.
4. **Secrets stay secret.** Google secret iCal link only in the Cloudflare
   worker env var. Family code never in code/screenshots/zips. Firebase web
   config is fine to commit; security is firestore.rules.
5. **Calendar is read-only Google iCal** via calendar-worker/. Not Firebase.
   Never write to Google Calendar from these apps.
6. **No device control** (TV power/volume, bulbs, AC) in this version.
   "Control the TV" = control what the hub shows: pages/widgets/slideshow.
7. **Bottom nav:** parent is `Home · Chores · Rewards · TV · Family · Meals`
   (Stars tab removed; Clara star details/edit live on Home → child details.
   Calendar is opened from the Home Calendar button. Meals = meal planner + pantry + shopping list.)
   Clara stays `Home · Chores · Monster · Stars · Rewards · Family` (Monster
   replaces Calendar on her phone; Calendar stays parent + TV). Monster
   items/avatars live inside Rewards on parent and the Monster tab on Clara.
   Mint/cream, dark green, white rounded cards, pink chips, red accents unless
   the family theme says otherwise.
8. **Mainly one hub page.** Extra pages = slideshow + night dim.
9. Astro may later read/add/remind via the same Firestore; approvals and
   star spending always need a parent's say-so. Don't build auto-approve.
10. One change at a time; run `node tests/core.test.js` and syntax-check
    JS before calling anything done. Tell TJ exactly how to test on phone/TV.
11. **Auto-deploy web.** The Android shells load the hosted web apps
    (Firebase Hosting `family-hub-f1b11`: `/parent/` and `/clara/`), so after
    any change to `parent-app/`, `clara-app/` or `shared/` passes tests, run
    `node tools/deploy-web.js` (builds `dist/web` + deploys Hosting). Phones
    pick it up on next app open/resume — no APK rebuild or install. Only
    `dist/web/` is uploaded; never put secrets/keystores there. Native shell
    changes (manifest/plugins/Java/icons) need `node tools/release-apk.js`
    (builds the APKs into `dist/updates` and uploads them to a private
    GitHub release; `updates.json` points the in-app updater at those
    download URLs). `tools/watch-web.js`
    is the optional save-to-deploy watcher for manual VS Code edits.
    Firebase CLI login is required once (`npx firebase-tools login` or the
    device-code flow).

## Where things live
- shared/core.js — seed data, roles, approve/redeem/theme/avatar/shop/notification-settings/timers logic (tested)
- shared/theme.css — shared look, CSS variables from theme
- shared/monsters/ — Monster Pack v7 runtime (catalog.json, monster-avatar.js, monster-animations.css, SVG/PNG art)
- parent-app/app.js, clara-app/app.js — tabbed single-page apps (Clara has Monster tab, no Calendar)
- firebase/ — rules + data model; shared/firebase.js — live adapter (avatar/shop/devices/notifications/timers/media upload)
- calendar-worker/worker.js — iCal -> JSON, RRULE expanded (read-only); supports optional `from`/`to` (YYYY-MM-DD) for month/week calendar views
- notifications-worker/worker.js — FCM HTTP v1 push worker (POST /notify + 5-min cron: quiet hours, digest, chore reminders); FIREBASE_SERVICE_ACCOUNT secret only on Cloudflare
- media-worker/worker.js — Cloudflare Worker + KV photo uploads (`POST /upload`, `GET /f/<key>`); parent-auth only; public image URLs for TV/backgrounds
- shared/notify.js — native Capacitor push wrapper (permission, token register, tap routing; browser no-op)
- shared/calendar.js — parent app calendar fetch/cache/format + month/week/planner helpers (uses CALENDAR_WORKER_URL)
- shared/hub-json.js + tools/build-hub-json.js — TV-safe hub snapshot builder
  (also used by parent-app publishTv() and the worker); CLI is optional preview
- calendar-worker/hub.js + worker.js `GET /hub.json` — reads Firestore
  `state/tv` (public read), sanitizes, merges live calendar for the TV
- parent-app/app.js `publishTv()` — debounced parent-only write to `state/tv`
- roku-hub/ — BrightScript/SceneGraph channel; FetchTask (Task node) polls
  DATA_URL in components/HubScene.brs every 60 s, repaints theme, slideshow,
  night dim, countdown widget (tests/hub.test.mjs covers the pipeline + Roku static checks)
- firebase.json + tools/deploy-web.js — Firebase Hosting of parent + Clara web
  apps and `dist/web/version.json` (auto-reload); `tools/watch-web.js` watcher
- shared/updater.js + FamilyHubUpdatePlugin.java (both apps) + tools/release-apk.js
  — web version.json auto-reload plus a native shell version check; shell
  settings live in each app's `capacitor.config.json` (`server.url`).
  `tools/release-apk.js` stages APKs in `dist/updates` and publishes them
  to a public GitHub release; `updates.json` points the in-app updater
  at the GitHub download URLs.
- Shared web files copied by build-www.js: core.js, theme.css, firebase.js,
  firebase-config.js, calendar.js, grid.js, hub-json.js, updater.js,
  permissions.js, notify.js (plus shared/monsters/ recursively)
- Android shells include `@capacitor/push-notifications` v6 and
  `android/app/google-services.json` (client config, safe to commit);
  `google-services.json` is project-level with both Android app IDs.
  `tools/build-apks.js` requires the push plugin in node_modules.
