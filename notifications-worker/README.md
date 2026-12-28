# notifications-worker — Family Hub push notifications (FCM HTTP v1)

Cloudflare Worker that sends push notifications to the installed parent and
Clara Android apps. Free Spark plan compatible (no Cloud Functions / Blaze).

- `POST /notify` — called by the web apps after chore/reward writes and by
  the **Send test push** button. Requires `Authorization: Bearer <Firebase ID
  token>`. Verifies the token with Identity Toolkit, looks up the caller's
  member role in Firestore (`families/{FAMILY_ID}/members/{uid}`), then sends
  to the matching audience's phones:
  - kid events (`choreSubmitted`, `rewardRequested`) → parent devices
  - parent events (`choreApproved`, `choreSentBack`, `rewardApproved`) → Clara
  - `test` → the caller's own role devices
- `GET /health` — `{ ok, service: "family-hub-notify", configured }`.
- `scheduled()` cron every 5 minutes — flushes quiet-hours and daily-digest
  queues in `notifyState/meta`, sends due chore reminders to Clara, and prunes
  dead FCM tokens from `devices/{token}`.

Settings (`families/{FAMILY_ID}/state/notifications`) are edited in Parent →
Family: per-event `instant | digest | off`, quiet hours, digest time, chore
reminder minutes, timezone. Messages are **stars only** — never dollars.

## One-time setup

1. Firebase Console → Project settings → Service accounts → **Generate new
   private key**. Save the JSON locally (never commit it, never paste it in
   chat).
2. Store it as a Cloudflare Worker secret:
   ```
   npx wrangler secret put FIREBASE_SERVICE_ACCOUNT -c notifications-worker/wrangler.toml
   ```
   Paste the entire JSON when prompted.
3. Deploy (from the repo root):
   ```
   npx wrangler deploy -c notifications-worker/wrangler.toml
   ```
4. Make sure `NOTIFY_WORKER_URL` in `shared/firebase-config.js` matches the
   printed `https://family-hub-notify.<subdomain>.workers.dev` URL (no
   trailing slash).
5. Publish `firebase/firestore.rules` so `devices/{token}` and
   `state/notifications` have rules:
   `npx firebase-tools deploy --only firestore:rules --project family-hub-f1b11`.

## Verify

- `GET https://family-hub-notify.<subdomain>.workers.dev/health` should show
  `"configured": true` after the secret is set.
- Parent → Family → **Send test push** should buzz the parent phone(s).
- Local tests: `node tests/notify.test.mjs`.

## Files

- `worker.js` — request handlers, FCM HTTP v1 JWT auth (Web Crypto), Firestore
  REST helpers, queue/digest/reminder cron logic.
- `wrangler.toml` — vars (public Firebase web config + `FAMILY_ID` +
  `DEFAULT_TZ`), cron trigger, deploy/secret comments.
