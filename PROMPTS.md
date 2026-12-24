# Next steps for opencode — one at a time, test after each

Tell opencode: "Read AGENTS.md and README.md first." Then give ONE prompt,
test it the way the prompt says, then move on.

## Prompt 1 — Firebase live sync
```
Read AGENTS.md first. Wire shared/firebase.js for real using the plan in
that file: Firebase Auth email/password, Firestore onSnapshot listeners for
theme, hub, chores, submissions, rewards, rewardRequests, clara/profile.
Keep demo mode working when DEMO_MODE is true. Both parents must be able to
approve/edit theme/control TV; Clara submits/requests; TV read-only.
Never show dollar values in clara-app.
Test: two browsers signed in as TJ and wife; Clara submits a chore in a
third; either parent approves; stars update everywhere without refresh.
Theme change in parent app repaints Clara app within seconds.
```

## Prompt 2 — Android APKs
```
Read AGENTS.md first. Build parent-app and clara-app with Capacitor
(tools/build-www.sh, webDir www). Add app icons from the monster/star art,
splash screens matching the mint theme, and keep the bottom nav clear of
the phone gesture bar.
Test: install parent APK on both parents' phones, Clara APK on her phone;
log in as each person; approve a chore from Mom's phone.
```

## Prompt 3 — Calendar worker live + recurring events
```
Read AGENTS.md first. Deploy calendar-worker to Cloudflare, set
SECRET_ICAL_URL as a worker secret (TJ pastes it, never commit it), expand
RRULE recurring events for the next 30 days, and point both apps + hub JSON
at CALENDAR_WORKER_URL. Calendar stays read-only.
Test: add a test event in Google Calendar; it appears in parent app,
Clara app, and TV within 15 minutes. Weekly recurring event shows weekly.
```

## Prompt 4 — Roku hub live data
```
Read AGENTS.md first. In roku-hub, fetch DATA_URL (hub JSON: theme incl.
custom background image, current page widgets, calendar, chores, Clara
stars, shopping, slideshow photos, night dim) with a Task node, poll every
60 seconds, repaint on theme change, rotate slideshow photos at the
configured seconds, dim at night. No dollar values on TV.
Test: sideload to the Roku; change theme + page in parent app; TV updates
within a minute. Slideshow page rotates; night dim kicks in on schedule.
```

## Prompt 5 — Photos + custom backgrounds polish
```
Read AGENTS.md first. Slideshow photo list managed in parent app (URLs),
custom background presets per season auto-suggested (Christmas, Halloween,
birthday), background preview before Apply everywhere.
Test: set a family photo as background from Mom's phone; Clara app and TV
show it; switch back to Christmas preset everywhere.
```
