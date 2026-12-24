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
  state/tv             { json: "<TV-safe snapshot JSON>", updatedAt, version: 1 }
                       Parent app publishes (debounced) whenever display state changes;
                       public read (so the Worker /hub.json can fetch it), parent write.
                       Snapshot is built by shared/hub-json.js: theme, pages/widgets,
                       chores, stars, shopping, photos, slideshow, nightDim, notes —
                       never dollar values, rewards, members, or secrets.
  chores/{id}          { title, icon, stars, schedule, days[], dueTime, assignee, active, addedBy }
  submissions/{id}     { choreId, title, kidId, status: waiting|approved|sent-back,
                         maxStars, starsAwarded, approvedBy, approvedAt,
                         reviewedBy, reviewedAt, message, submittedAt, createdAt }
  rewards/{id}         { title, icon, stars, kind: reward|avatar, active }
  rewardRequests/{id}  { rewardId, title, stars, kidId, status, approvedBy,
                         approvedAt, createdAt }
  clara/profile        { stars, streakDays }
  history/{id}         { text, at, createdAt, by }
```

`kidId` / `approvedBy` / `by` hold the member doc ID (the Auth UID).
`createdAt` is a client millisecond timestamp used for ordering; `at` is the
display label ("Just now"). Approvals run in a Firestore transaction: update
the submission/request, update `clara/profile`, add a `history` doc.

Calendar is NOT in Firebase. It is read-only Google iCal through
`calendar-worker/` (secret link stays in the worker's env var).

Star dollar value is never stored. It is a parent-app-only display
calculation (25¢/star) for pricing rewards fairly.

Live adapter: `shared/firebase.js` (Auth + onSnapshot listeners + writes).
Demo mode (`DEMO_MODE: true`) never loads Firebase; `shared/core.js`
localStorage stays in charge.

Astro access later: service account in Muse secure storage, same
collections; read/add/remind only, approvals/spending need TJ's word.
