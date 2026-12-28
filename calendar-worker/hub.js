/* TV hub JSON helpers for GET /hub.json (read-only, display-only).
   The parent app publishes a TV-safe snapshot to Firestore state/tv
   (public read, parents write). This module whitelists only display fields
   so dollar values, rewards, emails, or secrets can never reach the TV. */

/* TV grid: 10 columns x 7 rows. A layout entry is { widget, col, row, w, h }
   in whole cells (col 0-9, row 0-6, w 1-10, h 1-7). Overlaps are allowed:
   later entries draw on top on the Roku hub. */
export const GRID_COLS = 10;
export const GRID_ROWS = 7;
export const DEFAULT_MAIN_LAYOUT = [
  { widget: 'calendar', col: 0, row: 0, w: 4, h: 4 },
  { widget: 'chores', col: 4, row: 0, w: 4, h: 4 },
  { widget: 'clock', col: 8, row: 0, w: 2, h: 2 },
  { widget: 'stars', col: 8, row: 2, w: 2, h: 2 },
  { widget: 'notes', col: 0, row: 4, w: 2, h: 3 },
  { widget: 'countdown', col: 2, row: 4, w: 3, h: 3 },
  { widget: 'shopping', col: 5, row: 4, w: 5, h: 3 }
];
const MAIN_WIDGETS = ['calendar', 'chores', 'clock', 'stars', 'notes', 'countdown', 'shopping'];
const NIGHT_LAYOUT = [
  { widget: 'clock', col: 0, row: 0, w: 3, h: 2 },
  { widget: 'calendar', col: 3, row: 0, w: 5, h: 4 }
];
const cloneLayout = (list) => list.map(e => ({ widget: e.widget, col: e.col, row: e.row, w: e.w, h: e.h }));

export const DEFAULT_SNAPSHOT = {
  theme: {
    bg: '0xE6F2E4FF', bg2: '0xFDF0ECFF', card: '0xFFFFFFFF', ink: '0x0E3B24FF',
    muted: '0x6B7D6FFF', accent: '0xC1121FFF', chip: '0xFDE8ECFF', gold: '0xFFB703FF',
    backgroundImage: '', backgroundOverlay: 0
  },
  currentPage: 'Main hub',
  currentPageId: 'main',
  widgets: MAIN_WIDGETS.slice(),
  layout: cloneLayout(DEFAULT_MAIN_LAYOUT),
  pages: [
    { id: 'main', name: 'Main hub', type: 'widgets', widgets: MAIN_WIDGETS.slice(), layout: cloneLayout(DEFAULT_MAIN_LAYOUT) },
    { id: 'slideshow', name: 'Slideshow', type: 'slideshow', widgets: ['photos'], layout: [] },
    { id: 'night', name: 'Night dim', type: 'night', widgets: ['clock', 'calendar'], layout: cloneLayout(NIGHT_LAYOUT) }
  ],
  chores: ['Brush teeth before bed', 'Dishes', 'Shower', 'Clean Litter (waiting to rate)', 'Clean your room'],
  claraStars: 37,
  shopping: ['Milk', 'Eggs', 'Cat litter'],
  todo: ['Milk', 'Eggs', 'Cat litter'],
  weather: { label: '', lat: null, lon: null, units: 'fahrenheit' },
  timers: [],
  photos: [],
  slideshow: { enabled: true, secondsPerPhoto: 8 },
  nightDim: { enabled: true, start: '9:00 PM', end: '7:00 AM', startHour: 21, endHour: 7 },
  dinner: [],
  locations: [],
  locationMarkers: [],
  locationMapUrl: '',
  notes: 'Back to school Jan 4'
};

const ROKU_COLOR = /^0x[0-9A-Fa-f]{8}$/;
const WIDGET_NAMES = ['calendar', 'planner', 'chores', 'weather', 'shopping', 'todo', 'stars', 'countdown', 'dinner', 'locations', 'photos', 'clock', 'notes'];
const GRID_SIZES = { calendar: [5, 4], planner: [5, 5], chores: [5, 4], weather: [4, 3], clock: [3, 2], stars: [2, 2], shopping: [3, 3], todo: [3, 3], countdown: [3, 3], dinner: [4, 4], locations: [5, 4], notes: [2, 3] };
const PAGE_TYPES = ['widgets', 'slideshow', 'night'];

function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

function color(v, fb) {
  const s = typeof v === 'string' ? v.trim() : '';
  return ROKU_COLOR.test(s) ? '0x' + s.slice(2).toUpperCase() : fb;
}

function num(v, fb, min, max) {
  const n = typeof v === 'number' ? v : Number(v);
  if (!isFinite(n)) return fb;
  return Math.max(min, Math.min(max, n));
}

function intNum(v, fb, min, max) { return Math.round(num(v, fb, min, max)); }

function text(v, fb, maxLen) {
  if (typeof v !== 'string') return fb;
  const s = v.trim();
  if (!s) return fb;
  return s.slice(0, maxLen || 200);
}

function httpUrl(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  return /^https?:\/\/\S+$/i.test(s) ? s.slice(0, 2000) : '';
}

function cleanTimerText(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max || 60);
}

/* Countdown timers are display-only: id/title/icon/targetAt ISO instant,
   max 12. Anything else (including dollar values) is dropped. */
export function sanitizeTimers(v) {
  const out = [];
  if (!Array.isArray(v)) return out;
  const seen = new Set();
  for (const raw of v) {
    if (!isObj(raw) || out.length >= 12) continue;
    const title = cleanTimerText(raw.title, 60);
    if (!title) continue;
    const rawTarget = typeof raw.targetAt === 'string' ? raw.targetAt.trim() : '';
    if (!rawTarget || rawTarget.length > 80) continue;
    const ms = Date.parse(rawTarget);
    if (!isFinite(ms)) continue;
    let id = typeof raw.id === 'string' ? raw.id.trim() : '';
    id = id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
    if (!id || seen.has(id)) {
      let n = out.length + 1;
      id = 'timer-' + n;
      while (seen.has(id)) { n++; id = 'timer-' + n; }
    }
    seen.add(id);
    out.push({
      id,
      title,
      icon: cleanTimerText(raw.icon, 8) || '⏳',
      targetAt: new Date(ms).toISOString()
    });
  }
  return out;
}

function strList(v, maxItems, maxLen) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const x of v) {
    if (typeof x !== 'string') continue;
    const s = x.trim();
    if (!s) continue;
    out.push(s.slice(0, maxLen || 200));
    if (out.length >= maxItems) break;
  }
  return out;
}

function widgetList(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const x of v) {
    if (typeof x !== 'string') continue;
    const k = x.trim().toLowerCase();
    if (WIDGET_NAMES.includes(k) && !out.includes(k)) out.push(k);
    if (out.length >= 12) break;
  }
  return out;
}

function pageId(v, fb) {
  const s = typeof v === 'string' ? v.trim() : '';
  return /^[A-Za-z0-9_-]{1,60}$/.test(s) ? s : fb;
}

function pageType(v) {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return PAGE_TYPES.includes(s) ? s : 'widgets';
}

function gridId(v) {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return GRID_SIZES[s] ? s : '';
}

/* Whitelist + clamp a page layout into the 10x7 grid (order kept = draw
   order; overlapping entries are fine, they layer on the TV). */
function layoutList(v) {
  const out = [];
  if (!Array.isArray(v)) return out;
  const seen = new Set();
  for (const e of v) {
    if (!isObj(e) || out.length >= 12) continue;
    const k = gridId(e.widget != null ? e.widget : (e.id != null ? e.id : e.type));
    if (!k || seen.has(k)) continue;
    const col = intNum(e.col, 0, 0, GRID_COLS - 1);
    const row = intNum(e.row, 0, 0, GRID_ROWS - 1);
    const w = intNum(e.w, 1, 1, GRID_COLS - col);
    const h = intNum(e.h, 1, 1, GRID_ROWS - row);
    seen.add(k);
    out.push({ widget: k, col, row, w, h });
  }
  return out;
}

function rectHit(a, b) {
  return !(a.col >= b.col + b.w || b.col >= a.col + a.w || a.row >= b.row + b.h || b.row >= a.row + a.h);
}
function firstFit(layout, w, h) {
  for (let row = 0; row <= GRID_ROWS - h; row++) {
    for (let col = 0; col <= GRID_COLS - w; col++) {
      const cand = { col, row, w, h };
      if (!layout.some(e => rectHit(cand, e))) return { col, row };
    }
  }
  return null;
}

/* Default packed layout for legacy pages that have widgets but no layout
   (main page gets Clock added so the TV never loses its clock). */
function packLayout(widgets, opts) {
  opts = opts || {};
  const out = [], seen = new Set(), ids = [];
  if (Array.isArray(widgets)) {
    for (const w of widgets) {
      const k = gridId(w);
      if (k && !seen.has(k)) { seen.add(k); ids.push(k); }
    }
  }
  if (opts.ensureClock && !seen.has('clock')) ids.push('clock');
  for (const k of ids) {
    const sz = GRID_SIZES[k];
    const spot = firstFit(out, sz[0], sz[1]) || { col: 0, row: 0 };
    out.push({ widget: k, col: spot.col, row: spot.row, w: sz[0], h: sz[1] });
  }
  return out;
}

/* Parse "9:00 PM" / "21:00" / "9 PM" into a 0-23 hour. */
export function parseHourLabel(label, fallback) {
  const m = String(label == null ? '' : label).match(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?/i);
  if (!m) return fallback;
  let h = Number(m[1]);
  const ap = (m[3] || '').toUpperCase();
  if (ap === 'PM' && h < 12) h += 12;
  if (ap === 'AM' && h === 12) h = 0;
  if (!isFinite(h) || h < 0 || h > 23) return fallback;
  return Math.round(h);
}

/* Whitelist + clamp a snapshot into the TV-safe hub shape. Unknown keys
   (dollars, rewards, members, calendar, etc.) are dropped. */
export function sanitizeHubSnapshot(raw) {
  const d = DEFAULT_SNAPSHOT;
  const src = isObj(raw) ? raw : {};
  const t = isObj(src.theme) ? src.theme : {};
  const dt = d.theme;
  const theme = {
    bg: color(t.bg, dt.bg), bg2: color(t.bg2, dt.bg2), card: color(t.card, dt.card),
    ink: color(t.ink, dt.ink), muted: color(t.muted, dt.muted), accent: color(t.accent, dt.accent),
    chip: color(t.chip, dt.chip), gold: color(t.gold, dt.gold),
    backgroundImage: httpUrl(t.backgroundImage),
    backgroundOverlay: num(t.backgroundOverlay, 0, 0, 0.8)
  };

  const pages = [];
  const seenPages = new Set();
  if (Array.isArray(src.pages)) {
    for (const p of src.pages) {
      if (!isObj(p) || pages.length >= 12) continue;
      let id = pageId(p.id, 'page-' + (pages.length + 1));
      if (seenPages.has(id)) {
        let n = pages.length + 1, cand = 'page-' + n;
        while (seenPages.has(cand)) { n++; cand = 'page-' + n; }
        id = cand;
      }
      const type = pageType(p.type);
      const hasLayout = Array.isArray(p.layout);
      let layout = layoutList(p.layout);
      let widgets = layout.length ? layout.map(e => e.widget) : widgetList(p.widgets);
      if (!hasLayout && type !== 'slideshow') {
        layout = packLayout(widgets, { ensureClock: id === 'main' });
        widgets = layout.length ? layout.map(e => e.widget) : widgets;
      } else if (hasLayout && type !== 'slideshow') {
        widgets = layout.map(e => e.widget);
      }
      if (id === 'main' && (type !== 'widgets' || (!layout.length && !widgets.length))) {
        layout = cloneLayout(DEFAULT_MAIN_LAYOUT);
        widgets = MAIN_WIDGETS.slice();
      }
      seenPages.add(id);
      pages.push({
        id,
        name: text(p.name, 'Page ' + (pages.length + 1), 60),
        type: id === 'main' ? 'widgets' : type,
        widgets,
        layout
      });
    }
  }
  if (pages.length) {
    const mainIdx = pages.findIndex(p => p.id === 'main');
    if (mainIdx === -1) {
      if (pages.length >= 12) pages.pop();
      pages.unshift({
        id: 'main', name: 'Main hub', type: 'widgets',
        widgets: MAIN_WIDGETS.slice(), layout: cloneLayout(DEFAULT_MAIN_LAYOUT)
      });
    } else if (mainIdx > 0) {
      const mainPage = pages.splice(mainIdx, 1)[0];
      pages.unshift(mainPage);
    }
  }
  const finalPages = pages.length ? pages
    : d.pages.map(p => ({ id: p.id, name: p.name, type: p.type, widgets: p.widgets.slice(), layout: cloneLayout(p.layout) }));

  const currentPageId = pageId(src.currentPageId, finalPages[0].id);
  const activePage = finalPages.find(p => p.id === currentPageId) || finalPages[0];

  const sl = isObj(src.slideshow) ? src.slideshow : {};
  const nd = isObj(src.nightDim) ? src.nightDim : {};
  const photos = [];
  if (Array.isArray(src.photos)) {
    for (const p of src.photos) {
      const u = httpUrl(p);
      if (u && photos.length < 60) photos.push(u);
    }
  }

  return {
    theme,
    currentPage: activePage.name,
    currentPageId: activePage.id,
    widgets: activePage.widgets.slice(),
    layout: cloneLayout(activePage.layout),
    pages: finalPages.map(pg => ({
      id: pg.id, name: pg.name, type: pg.type,
      widgets: pg.widgets.slice(), layout: cloneLayout(pg.layout)
    })),
    chores: src.chores === undefined ? d.chores.slice() : strList(src.chores, 40, 160),
    claraStars: src.claraStars === undefined ? d.claraStars : intNum(src.claraStars, 0, 0, 1000000),
    shopping: src.shopping === undefined ? d.shopping.slice() : strList(src.shopping, 60, 160),
    todo: src.todo === undefined ? (src.shopping === undefined ? d.todo.slice() : strList(src.shopping, 60, 160)) : strList(src.todo, 60, 160),
    weather: (function(w){
      w = isObj(w) ? w : {};
      const lat = num(w.lat, null, -90, 90);
      const lon = num(w.lon, null, -180, 180);
      return {
        label: typeof w.label === 'string' ? w.label.trim().slice(0, 60) : (d.weather && d.weather.label || ''),
        lat: isFinite(lat) ? lat : null,
        lon: isFinite(lon) ? lon : null,
        units: w.units === 'celsius' ? 'celsius' : 'fahrenheit'
      };
    })(src.weather),
    timers: src.timers === undefined ? d.timers.map(t => ({ id: t.id, title: t.title, icon: t.icon, targetAt: t.targetAt })) : sanitizeTimers(src.timers),
    photos,
    slideshow: {
      enabled: typeof sl.enabled === 'boolean' ? sl.enabled : d.slideshow.enabled,
      secondsPerPhoto: intNum(sl.secondsPerPhoto, d.slideshow.secondsPerPhoto, 2, 3600)
    },
    nightDim: {
      enabled: typeof nd.enabled === 'boolean' ? nd.enabled : d.nightDim.enabled,
      start: text(nd.start, d.nightDim.start, 20),
      end: text(nd.end, d.nightDim.end, 20),
      startHour: intNum(nd.startHour, parseHourLabel(nd.start, d.nightDim.startHour), 0, 23),
      endHour: intNum(nd.endHour, parseHourLabel(nd.end, d.nightDim.endHour), 0, 23)
    },
    dinner: src.dinner === undefined ? d.dinner.slice() : strList(src.dinner, 14, 160),
    locations: src.locations === undefined ? d.locations.slice() : strList(src.locations, 20, 180),
    locationMarkers: (function(v){
      const out=[]; if(!Array.isArray(v)) return out;
      for (const m of v){
        if(!isObj(m) || out.length>=10) continue;
        const lat = num(m.lat, null, -90, 90);
        const lon = num(m.lon, null, -180, 180);
        if(!isFinite(lat) || !isFinite(lon)) continue;
        out.push({ name: cleanTimerText(m.name, 40) || 'Family', lat, lon, updatedAt: intNum(m.updatedAt, 0, 0, 9999999999999), ageLabel: cleanTimerText(m.ageLabel, 30) });
      }
      return out;
    })(src.locationMarkers),
    locationMapUrl: httpUrl(src.locationMapUrl),
    notes: typeof src.notes === 'string' ? src.notes.slice(0, 500) : d.notes
  };
}

/* Calendar lines in the same "Title - When" format the apps/TV used before. */
export function hubCalendarLines(events, limit) {
  const max = limit == null ? 60 : limit;
  return (events || []).slice(0, max).map(e => {
    const title = (e && e.title) ? String(e.title) : 'Untitled';
    const when = (e && e.when) ? String(e.when) : '';
    return title + ' - ' + when;
  });
}

export function buildHubDocument(snapshot, events, opts) {
  opts = opts || {};
  const base = sanitizeHubSnapshot(snapshot || DEFAULT_SNAPSHOT);
  const calEvents = Array.isArray(events) ? events : [];
  const nowIso = opts.nowIso || new Date().toISOString();
  const calEventObjs = calEvents.slice(0, opts.calendarLimit || 60).map(e => ({
    title: String((e && e.title) || 'Untitled').slice(0, 160),
    start: String((e && e.start) || '').slice(0, 40),
    end: String((e && e.end) || '').slice(0, 40),
    allDay: !!(e && e.allDay),
    when: String((e && e.when) || '').slice(0, 120)
  }));
  return Object.assign({
    version: 1,
    generatedAt: nowIso,
    source: opts.source || 'default',
    snapshotUpdatedAt: opts.snapshotUpdatedAt || ''
  }, base, {
    calendar: hubCalendarLines(calEvents, opts.calendarLimit || 60),
    calendarEvents: calEventObjs,
    calendarCount: calEvents.length,
    calendarSource: opts.calendarSource || 'unavailable',
    calendarUpdatedAt: opts.calendarUpdatedAt || ''
  });
}

/* Firestore REST URL for families/{FAMILY_ID}/state/tv (public-read doc). */
export function firestoreDocUrl(env) {
  const p = encodeURIComponent(env.FIREBASE_PROJECT_ID);
  const fam = encodeURIComponent(env.FAMILY_ID);
  const key = encodeURIComponent(env.FIREBASE_API_KEY);
  return 'https://firestore.googleapis.com/v1/projects/' + p +
    '/databases/(default)/documents/families/' + fam + '/state/tv?key=' + key;
}

/* Parse a Firestore REST document holding { json: "<snapshot json>", updatedAt }.
   Returns { snapshot, updatedAt } or null when the doc is malformed. */
export function parseFirestoreSnapshot(text) {
  let doc;
  try { doc = JSON.parse(text); } catch (e) { return null; }
  const fields = doc && doc.fields;
  if (!fields || !fields.json || typeof fields.json.stringValue !== 'string') return null;
  let snapshot;
  try { snapshot = JSON.parse(fields.json.stringValue); } catch (e) { return null; }
  if (!isObj(snapshot)) return null;
  let updatedAt = '';
  const f = fields.updatedAt || {};
  const raw = f.integerValue != null ? f.integerValue : f.doubleValue;
  const ms = Number(raw);
  if (isFinite(ms) && ms > 0) updatedAt = new Date(ms).toISOString();
  return { snapshot, updatedAt };
}
