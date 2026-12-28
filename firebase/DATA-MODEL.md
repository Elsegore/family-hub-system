# Firestore data model

One Firebase project for everything. Free Spark tier is plenty
(50,000 reads/day, 20,000 writes/day, 1 GiB stored).

```
families/{familyId}        { name }   // optional; falls back to FAMILY_NAME in config
  members/{uid}        { name, role: "parent" | "kid" | "tv", avatar }
                       Doc ID = the Firebase Auth UID. Two parent docs: TJ and
                       wife, both role "parent"; one kid (Clara); one tv.
  state/theme          { name, bg, bg2, card, ink, muted, accent, chip, gold,
                         background: { type: "gradient"|"color"|"image",
                                       value, overlay } }
                       Parent app writes; Clara app + TV listen and repaint.
                       Custom background = image URL (free tier has no file
                       storage; host the photo and paste its link).
  state/hub            { currentPageId, pages[], slideshow{enabled,secondsPerPhoto,photos[]},
                         nightDim{enabled,start,end}, shopping[], notes }
  state/timers         { timers:[{id,title,icon,targetAt}], updatedAt }
                         Custom countdown timers (Home + TV countdown widget).
                         targetAt is an ISO UTC instant; display is local on device/TV.
                         No dollar values.
  state/meals          { days: { "YYYY-MM-DD": { breakfast,lunch,dinner,snack,note } } }
                         Parent meal planner (day-by-day). Sparse: only days with content.
  state/pantry         { items:[{id,name,qty,expiresOn,category,note}], updatedAt }
                         Pantry inventory with expiration dates.
  state/tv             { json: "<TV-safe snapshot JSON>", updatedAt, version: 1 }
                       Parent app publishes (debounced) whenever display state changes;
                       public read (so the Worker /hub.json can fetch it), parent write.
                       Snapshot is built by shared/hub-json.js: theme, pages/widgets,
                       chores, stars, shopping, photos, slideshow, nightDim, notes —
                       never dollar values, rewards, members, or secrets.
  state/shop           { priceOverrides: { itemId: stars }, hidden: [ itemId ] }
                       Parent-only writes (stars only, never dollars). Overrides the
                       Monster Pack catalog prices and hides items from Clara's shop.
  state/notifications  { enabled, events: { choreSubmitted, rewardRequested,
                         choreApproved, choreSentBack, rewardApproved, choreReminder }
                         each "instant" | "digest" | "off",
                         quietHours: { enabled, start: "HH:MM", end: "HH:MM" },
                         digestTime: "HH:MM", reminders: { minutesBefore: 0..180 },
                         timezone: "IANA name" | "" }
                       Parent-only writes, members read. The notifications worker
                       enforces quiet hours / digests / chore due reminders.
  chores/{id}          { title, icon, stars, schedule, days[], dueTime, assignee, active, addedBy }
  submissions/{id}     { choreId, title, kidId, status: waiting|approved|sent-back,
                         maxStars, starsAwarded, approvedBy, approvedAt,
                         reviewedBy, reviewedAt, message, submittedAt, createdAt }
  rewards/{id}         { title, icon, stars, kind: reward|avatar, active }
                       (legacy avatar placeholder rewards are no longer seeded;
                        Monster Pack items come from shared/monsters/catalog.json
                        merged with state/shop overrides)
  rewardRequests/{id}  { rewardId, itemId?, title, stars, kidId, status, approvedBy,
                         approvedAt, createdAt }
                       itemId present for Monster Pack catalog items; approval adds
                       itemId to clara/profile.avatar.owned and deducts stars.
  clara/profile        { stars, streakDays, avatar: { monster, color,
                         equipped: { hats, clothes, face, props, pets, backdrops },
                         owned: [ itemId ] } }
                       Parents write stars/streak/owned; Clara (kid) may update only
                       avatar.monster, avatar.color, avatar.equipped with items that
                       are already in owned (firestore.rules kidAvatarOk).
  history/{id}         { text, at, createdAt, by }
  devices/{token}      { uid, role: "parent"|"kid", platform: "android", updatedAt }
                       Native phone FCM tokens. Parent read/remove; parent+kid write
                       their own token (uid must equal request.auth.uid). The worker
                       prunes unregistered tokens via the service account.
  notifyState/meta     { itemsJson, lastDigestDate, remindersJson }
                       Worker-only queue/dedupe doc (no client rules; service
                       account access only).
```

`kidId` / `approvedBy` / `by` hold the member doc ID (the Auth UID).
`createdAt` is a client millisecond timestamp used for ordering; `at` is the
display label ("Just now"). Approvals run in a Firestore transaction: update
the submission/request, update `clara/profile`, add a `history` doc.

Calendar is NOT in Firebase. It is read-only Google iCal through
`calendar-worker/` (secret link stays in the worker's env var). The parent app
and TV show calendar; Clara's app has a Monster tab instead.

Push notifications are sent by `notifications-worker/` (Cloudflare Worker +
FCM HTTP v1). It authenticates the caller's Firebase ID token (Identity
Toolkit REST), checks their member role, reads `state/notifications` +
`devices`, and uses a Firebase service-account key stored only as the
`FIREBASE_SERVICE_ACCOUNT` Worker secret. Notifications never include dollar
values — stars only.

Star dollar value is never stored. It is a parent-app-only display
calculation (25¢/star) for pricing rewards fairly.

Live adapter: `shared/firebase.js` (Auth + onSnapshot listeners + writes).
Demo mode (`DEMO_MODE: true`) never loads Firebase; `shared/core.js`
localStorage stays in charge.

Astro access later: service account in Muse secure storage, same
collections; read/add/remind only, approvals/spending need TJ's word.
