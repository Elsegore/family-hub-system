# Theme & custom backgrounds — how sync works

One theme document is the single source of truth:

- Demo: `state.theme` in localStorage; both apps on the same origin hear
  the `storage` event and repaint. Open parent + Clara tabs to see it.
- Firebase: `families/{id}/state/theme`. Parent app writes; Clara app
  listens with onSnapshot and calls `FH.applyTheme(theme, documentElement)`,
  which sets CSS variables (`--bg`, `--ink`, `--accent`, `--card`, `--chip`,
  `--app-background`, `--bg-overlay`). All styling uses those variables, so
  the whole app repaints instantly.
- Roku: the parent app publishes a TV-safe snapshot (theme colors +
  `backgroundImage` URL + overlay) to `families/{id}/state/tv`; the Worker's
  `GET /hub.json` whitelists it and merges live calendar lines; the channel
  polls every 60 s and repaints theme/background/page (see
  `roku-hub/components/HubScene.brs`). No dollar values are ever in it.

Either parent can change it (role `parent` in firestore.rules).
Presets: Mint, Christmas, Ocean, Sunset, Halloween, Birthday.
Custom: background image URL or phone-picked photo (demo), accent/text/card/
chip color pickers, white-overlay softness so text stays readable on photos.

Firebase free tier has no file storage, so background/slideshow photos are
hosted by URL (Firebase Hosting free tier works: drop images in hosting and
paste their links).
