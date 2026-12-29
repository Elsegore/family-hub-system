/* Run: node tests/hub.test.mjs
   Tests the TV hub pipeline: worker GET /hub.json (Firestore snapshot +
   calendar merge, default fallback, error handling), snapshot sanitizer,
   parent publisher static checks, Roku channel static checks, Firestore
   rules. No network: all upstream fetches are mocked. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  DEFAULT_SNAPSHOT, sanitizeHubSnapshot, hubCalendarLines, buildHubDocument,
  firestoreDocUrl, parseFirestoreSnapshot, parseHourLabel
} from '../calendar-worker/hub.js';
import { handleRequest, handleHubRequest } from '../calendar-worker/worker.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const HUB = require('../shared/hub-json.js');
const FH = require('../shared/core.js');
const GRID = require('../shared/grid.js');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, detail === undefined ? '' : detail); }
}

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0); // Tue Dec 22 2026, 6:00 AM Chicago
const NOW_ISO = new Date(NOW).toISOString();
const UPDATED_AT = Date.UTC(2026, 11, 22, 11, 59, 0);
const SECRET_URL = 'https://calendar.google.com/calendar/ical/secret-private-id/basic.ics';

function ics(events) {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//FamilyHubHubTest//EN', 'X-WR-TIMEZONE:America/Chicago',
    ...events, 'END:VCALENDAR'].join('\r\n');
}
const ICS_TEXT = ics([
  ['BEGIN:VEVENT', 'UID:xmas', 'SUMMARY:Christmas Day', 'DTSTART;VALUE=DATE:20261225', 'DTEND;VALUE=DATE:20261226', 'END:VEVENT'].join('\r\n'),
  ['BEGIN:VEVENT', 'UID:soccer', 'SUMMARY:Soccer practice', 'DTSTART;TZID=America/Chicago:20261222T180000',
    'DTEND;TZID=America/Chicago:20261222T190000', 'END:VEVENT'].join('\r\n')
]);

function mockResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => body };
}
function mockFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, method: (init && init.method) || 'GET' });
    return handler(url, init);
  };
  fn.calls = calls;
  return fn;
}
function firestoreDoc(snapshot, updatedAtMs) {
  return JSON.stringify({
    name: 'projects/proj/databases/(default)/documents/families/fam/state/tv',
    fields: {
      json: { stringValue: typeof snapshot === 'string' ? snapshot : JSON.stringify(snapshot) },
      updatedAt: { integerValue: String(updatedAtMs) },
      version: { integerValue: '1' }
    },
    updateTime: '2026-12-22T11:59:00Z'
  });
}

/* Snapshot built exactly like the parent app does, then deliberately polluted
   with fields that must never reach the TV. */
function parentSnapshot() {
  const st = FH.seedState();
  st.clara.stars = 42;
  st.theme = JSON.parse(JSON.stringify(FH.THEME_PRESETS.ocean));
  st.theme.background = { type: 'image', value: 'https://example.com/family.jpg', overlay: 0.3 };
  st.hub.currentPageId = 'main';
  st.hub.slideshow = {
    enabled: true, secondsPerPhoto: 12,
    photos: ['https://example.com/a.jpg', 'javascript:alert(1)', 'data:image/png;base64,xx', 'https://example.com/b.jpg']
  };
  st.hub.nightDim = { enabled: true, start: '10:30 PM', end: '6:15 AM' };
  st.hub.shopping.push('Bread');
  st.submissions.push({ id: 'sub-x', choreId: 'dishes', status: 'waiting' });
  st.chores[4].active = false;
  const snap = HUB.buildHubJson(st, [], { calendarSource: 'worker' });
  delete snap.generatedAt; // parent lets the worker stamp generatedAt
  snap.dollars = 25.5;
  snap.starValueDollars = 99;
  snap.rewards = [{ title: 'Pizza $5', stars: 20 }];
  snap.secret = 'SECRET_ICAL_URL';
  return snap;
}

const ENV_FB = {
  FIREBASE_PROJECT_ID: 'proj', FIREBASE_API_KEY: 'AIzaTESTKEY123', FAMILY_ID: 'fam',
  SECRET_ICAL_URL: SECRET_URL
};

try {
  /* ---------- 1. sanitizer + helpers ---------- */
  const d = sanitizeHubSnapshot(null);
  check('hub sanitize: null -> full default snapshot',
    d.currentPageId === 'main' && d.pages.length === 3 && d.theme.bg === '0xE6F2E4FF' &&
    d.claraStars === 37 && d.slideshow.secondsPerPhoto === 8 && d.nightDim.startHour === 21 && d.nightDim.endHour === 7,
    JSON.stringify({ id: d.currentPageId, stars: d.claraStars }));
  check('hub default snapshot: no dollar values or pricing helpers',
    JSON.stringify(DEFAULT_SNAPSHOT).indexOf('$') === -1 && !/starValue|STAR_VALUE|dollar/i.test(JSON.stringify(DEFAULT_SNAPSHOT)));

  const dirty = {
    theme: { bg: '0xff8500ff', accent: '#bad', backgroundImage: 'ftp://x/y.jpg', backgroundOverlay: 9 },
    pages: [
      { id: 'p1', name: '   ', type: 'weird', widgets: ['Calendar', 'calendar', 'bogus', 'stars', 'notes', 'notes', 'x'] },
      'nope',
      { id: 'bad id!', name: 'Second', type: 'slideshow', widgets: ['photos'] }
    ],
    currentPageId: 'missing',
    chores: ['Chore', 5, '', '   '],
    claraStars: -5,
    shopping: 'not-array',
    photos: ['http://ok/a.png', 'https://ok/b.png', 'ftp://no', 'data:image/png;base64,xx', 42],
    slideshow: { enabled: 'yes', secondsPerPhoto: 99999 },
    nightDim: { enabled: false, start: '10:30 PM', end: '6:15 AM' },
    notes: 'x'.repeat(600),
    dollars: 25,
    rewards: [{ title: '$5' }],
    starValueDollars: 1.25
  };
  const s = sanitizeHubSnapshot(dirty);
  check('hub sanitize: theme clamps + normalizes Roku hex + drops bad image/overlay',
    s.theme.bg === '0xFF8500FF' && s.theme.accent === '0xC1121FFF' && s.theme.backgroundImage === '' && s.theme.backgroundOverlay === 0.8,
    JSON.stringify(s.theme));
  check('hub sanitize: pages/widgets filtered + fallback ids + Main protected/first',
    s.pages.length === 3 && s.pages[0].id === 'main' && s.pages[0].type === 'widgets' &&
    s.pages[1].id === 'p1' && s.pages[1].name === 'Page 1' && s.pages[1].type === 'widgets' &&
    s.pages[1].widgets.join(',') === 'calendar,stars,notes' && s.pages[2].id === 'page-2' && s.pages[2].type === 'slideshow' &&
    s.currentPageId === 'main' && s.currentPage === 'Main hub' && s.widgets.join(',').includes('calendar'),
    JSON.stringify({ pages: s.pages, id: s.currentPageId, cur: s.currentPage }));
  check('hub sanitize: lists/photos/stars clamped',
    s.chores.length === 1 && s.chores[0] === 'Chore' && s.claraStars === 0 && Array.isArray(s.shopping) && s.shopping.length === 0 &&
    s.photos.length === 2 && s.photos[0] === 'http://ok/a.png' && s.photos[1] === 'https://ok/b.png',
    JSON.stringify({ chores: s.chores, photos: s.photos, stars: s.claraStars }));
  check('hub sanitize: slideshow + nightDim bounds and label parsing',
    s.slideshow.enabled === true && s.slideshow.secondsPerPhoto === 3600 &&
    s.nightDim.enabled === false && s.nightDim.startHour === 22 && s.nightDim.endHour === 6,
    JSON.stringify({ ss: s.slideshow, nd: s.nightDim }));
  check('hub sanitize: long notes truncated + unknown/dollar keys dropped',
    s.notes.length === 500 && !('dollars' in s) && !('rewards' in s) && !('starValueDollars' in s) && JSON.stringify(s).indexOf('$') === -1);

  const emptyPages = sanitizeHubSnapshot({ pages: [] });
  check('hub sanitize: empty pages fall back to starter pages', emptyPages.pages.length === 3 && emptyPages.currentPageId === 'main');

  /* ---------- 1b. 10x7 grid layout: helpers + sanitizer ---------- */
  check('grid: 10 cols x 7 rows, supported widgets incl planner/todo/weather/dinner/locations, default main layout full-screen with clock + stars + countdown',
    GRID.COLS === 10 && GRID.ROWS === 7 &&
    GRID.CATALOG.map(c => c.id).join(',') === 'calendar,planner,chores,clock,stars,shopping,todo,weather,dinner,locations,countdown,notes' &&
    GRID.DEFAULT_MAIN_LAYOUT.length === 7 &&
    GRID.DEFAULT_MAIN_LAYOUT.every(e => e.col >= 0 && e.row >= 0 && e.col + e.w <= 10 && e.row + e.h <= 7) &&
    GRID.DEFAULT_MAIN_LAYOUT.some(e => e.widget === 'clock') && GRID.DEFAULT_MAIN_LAYOUT.some(e => e.widget === 'stars') &&
    GRID.DEFAULT_MAIN_LAYOUT.some(e => e.widget === 'countdown'));
  check('grid: default main layout tiles the whole screen without gaps',
    (function () {
      const cells = new Set();
      for (const e of GRID.DEFAULT_MAIN_LAYOUT)
        for (let r = e.row; r < e.row + e.h; r++)
          for (let c = e.col; c < e.col + e.w; c++) cells.add(c + ',' + r);
      return cells.size === 70;
    })());
  const gSan = GRID.sanitizeLayout([
    { widget: 'calendar', col: 8, row: 6, w: 9, h: 9 },
    { widget: 'calendar', col: 0, row: 0, w: 2, h: 2 },
    { widget: 'bogus', col: 0, row: 0, w: 2, h: 2 },
    { widget: 'Clock', col: -3, row: 99, w: 0, h: 'x' },
    { widget: 'stars', col: 9, row: 6, w: 1, h: 1 },
    'nope'
  ]);
  check('grid: sanitize clamps bounds, drops unknown + duplicate widgets, keeps overlap (stars over calendar)',
    gSan.length === 3 && gSan[0].widget === 'calendar' && gSan[0].col === 8 && gSan[0].row === 6 &&
    gSan[0].w === 2 && gSan[0].h === 1 && gSan[1].widget === 'clock' && gSan[1].col === 0 && gSan[1].row === 6 &&
    gSan[1].w === 1 && gSan[1].h === 1 && gSan[2].widget === 'stars' && gSan[2].col === 9 && gSan[2].row === 6 &&
    gSan[2].w === 1 && gSan[2].h === 1 && GRID.overlaps(gSan[0], gSan[2]),
    JSON.stringify(gSan));
  check('grid: legacy pack keeps supported widgets (incl weather/countdown), adds clock on main, stays in bounds; explicit empty layout stays empty',
    (function () {
      const legacy = GRID.layoutForPage({ id: 'main', widgets: ['calendar', 'weather', 'chores', 'countdown', 'stars'] });
      const ids = legacy.map(e => e.widget).join(',');
      const empty = GRID.layoutForPage({ id: 'main', widgets: [], layout: [] });
      const custom = GRID.layoutForPage({ id: 'p2', widgets: ['notes'], layout: [{ widget: 'notes', col: 7, row: 5, w: 3, h: 2 }] });
      return ids === 'calendar,weather,chores,countdown,stars,clock' && legacy.every(e => e.col + e.w <= 10 && e.row + e.h <= 7) &&
        empty.length === 0 && custom.length === 1 && custom[0].col === 7 && custom[0].row === 5 && custom[0].w === 3 && custom[0].h === 2;
    })());
  check('grid: move/resize clamp in bounds, add uses first free spot, bringToFront reorders, overlaps allowed',
    (function () {
      let lay = GRID.DEFAULT_MAIN_LAYOUT.map(e => Object.assign({}, e));
      lay = GRID.moveWidget(lay, 'stars', 9, 9);
      const st = lay.find(e => e.widget === 'stars');
      lay = GRID.resizeWidget(lay, 'stars', 99, 99);
      const st2 = lay.find(e => e.widget === 'stars');
      const front = GRID.bringToFront(lay, 'calendar');
      const added = GRID.addWidget([{ widget: 'notes', col: 0, row: 0, w: 10, h: 7 }], 'stars');
      const overlapMove = GRID.moveWidget(GRID.DEFAULT_MAIN_LAYOUT, 'notes', 0, 0);
      const note = overlapMove.find(e => e.widget === 'notes');
      return st.col === 8 && st.row === 5 && st2.w === 2 && st2.h === 2 &&
        front[front.length - 1].widget === 'calendar' && front.length === lay.length &&
        added && added.find(e => e.widget === 'stars').col === 0 && added.find(e => e.widget === 'stars').row === 0 &&
        note.col === 0 && note.row === 0 && overlapMove.length === 7;
    })());
  check('grid: hub-json snapshot emits layout + keeps widgets synced with layout order',
    (function () {
      const st = FH.seedState();
      const doc = HUB.buildHubJson(st, [], { calendarSource: 'worker' });
      const main = doc.pages.find(p => p.id === 'main');
      const ok1 = doc.layout.length === 7 && main.layout.length === 7 &&
        doc.widgets.join(',') === doc.layout.map(e => e.widget).join(',') &&
        main.layout.some(e => e.widget === 'clock') && main.layout.some(e => e.widget === 'countdown');
      st.hub.pages[0] = { id: 'main', name: 'Old page', type: 'widgets', widgets: ['calendar', 'bogus', 'chores', 'stars'] };
      const legacy = HUB.buildHubJson(st, [], { calendarSource: 'worker' });
      const lw = legacy.layout.map(e => e.widget).join(',');
      const ok2 = lw === 'calendar,chores,stars,clock' && legacy.layout.every(e => e.col >= 0 && e.row >= 0 && e.col + e.w <= 10 && e.row + e.h <= 7);
      st.hub.pages[0] = { id: 'main', name: 'Main', type: 'widgets', widgets: ['clock', 'chores'],
        layout: [{ widget: 'clock', col: 2, row: 2, w: 4, h: 4 }, { widget: 'chores', col: 3, row: 3, w: 3, h: 3 }] };
      const ov = HUB.buildHubJson(st, [], { calendarSource: 'worker' });
      const ok3 = ov.layout.length === 2 && ov.layout[0].col === 2 && ov.layout[1].col === 3 &&
        GRID.overlaps(ov.layout[0], ov.layout[1]) && ov.widgets.join(',') === 'clock,chores';
      return ok1 && ok2 && ok3;
    })());
  const wGrid = sanitizeHubSnapshot({
    pages: [
      { id: 'main', name: 'Main hub', type: 'widgets',
        widgets: ['whatever'],
        layout: [
          { widget: 'calendar', col: 1, row: 1, w: 6, h: 4 },
          { widget: 'stars', col: 4, row: 3, w: 99, h: 99 },
          { widget: 'stars', col: 0, row: 0 },
          { widget: 'bogus', col: 0, row: 0, w: 2, h: 2 },
          { widget: 'clock', col: -5, row: 9, w: 0, h: 0 },
          { widget: 'notes', col: 8, row: 6, w: 1, h: 1 }
        ] }
    ],
    currentPageId: 'main'
  });
  check('hub sanitize: layout allows overlap, clamps into 10x7, drops unknown/dupes, keeps order, widgets follow layout',
    wGrid.layout.length === 4 &&
    wGrid.layout.map(e => e.widget).join(',') === 'calendar,stars,clock,notes' &&
    wGrid.layout[0].col === 1 && wGrid.layout[0].row === 1 && wGrid.layout[0].w === 6 && wGrid.layout[0].h === 4 &&
    wGrid.layout[1].col === 4 && wGrid.layout[1].row === 3 && wGrid.layout[1].w === 6 && wGrid.layout[1].h === 4 &&
    GRID.overlaps(wGrid.layout[0], wGrid.layout[1]) &&
    wGrid.layout[2].col === 0 && wGrid.layout[2].row === 6 && wGrid.layout[2].w === 1 && wGrid.layout[2].h === 1 &&
    wGrid.layout[3].col === 8 && wGrid.layout[3].row === 6 && wGrid.layout[3].w === 1 && wGrid.layout[3].h === 1 &&
    wGrid.widgets.join(',') === 'calendar,stars,clock,notes' && wGrid.pages[0].layout.length === 4,
    JSON.stringify(wGrid.layout));
  const legacyW = sanitizeHubSnapshot({ pages: [{ id: 'main', name: 'Main hub', type: 'widgets', widgets: ['calendar', 'bogus', 'stars', 'countdown'] }] });
  check('hub sanitize: legacy page without layout gets packed grid with clock (countdown now supported); main never becomes empty',
    legacyW.pages[0].layout.map(e => e.widget).join(',') === 'calendar,stars,countdown,clock' &&
    legacyW.pages[0].layout.every(e => e.col + e.w <= 10 && e.row + e.h <= 7) &&
    legacyW.widgets.join(',') === 'calendar,stars,countdown,clock' &&
    sanitizeHubSnapshot({ pages: [{ id: 'main', name: 'Empty', type: 'widgets', widgets: [], layout: [] }] }).pages[0].layout.length > 0);
  check('hub default snapshot: main layout has clock + stars + countdown, 10x7 bounds',
    DEFAULT_SNAPSHOT.layout.length === 7 && DEFAULT_SNAPSHOT.layout.some(e => e.widget === 'clock') &&
    DEFAULT_SNAPSHOT.layout.some(e => e.widget === 'stars') && DEFAULT_SNAPSHOT.layout.some(e => e.widget === 'countdown') &&
    DEFAULT_SNAPSHOT.pages[0].layout.length === 7 &&
    DEFAULT_SNAPSHOT.layout.every(e => e.col >= 0 && e.row >= 0 && e.col + e.w <= 10 && e.row + e.h <= 7));

  check('hub parseHourLabel: 12h + 24h + bad labels',
    parseHourLabel('9:00 PM', 0) === 21 && parseHourLabel('12:00 AM', 9) === 0 && parseHourLabel('12:30 PM', 9) === 12 &&
    parseHourLabel('6:15 AM', 9) === 6 && parseHourLabel('00:30', 9) === 0 && parseHourLabel('21:00', 9) === 21 &&
    parseHourLabel('nope', 7) === 7 && parseHourLabel(null, 8) === 8);

  const linesTest = hubCalendarLines([{ title: 'A', when: 'Today' }, { when: 'Now' }, { title: 'B' }], 2);
  check('hub calendar lines: title - when with fallbacks + limit',
    linesTest.length === 2 && linesTest[0] === 'A - Today' && linesTest[1] === 'Untitled - Now', JSON.stringify(linesTest));

  const docTest = buildHubDocument({ currentPageId: 'slideshow' }, [{ title: 'X', when: 'Y' }], {
    nowIso: NOW_ISO, source: 'firestore', snapshotUpdatedAt: '2026-12-22T11:00:00.000Z',
    calendarSource: 'worker', calendarUpdatedAt: NOW_ISO
  });
  check('hub build document: merges snapshot + calendar metadata',
    docTest.version === 1 && docTest.generatedAt === NOW_ISO && docTest.source === 'firestore' &&
    docTest.snapshotUpdatedAt === '2026-12-22T11:00:00.000Z' && docTest.calendar[0] === 'X - Y' &&
    docTest.calendarCount === 1 && docTest.calendarSource === 'worker' && docTest.calendarUpdatedAt === NOW_ISO &&
    JSON.stringify(docTest).indexOf('$') === -1);

  check('hub firestore URL: encodes project/family/api key',
    firestoreDocUrl({ FIREBASE_PROJECT_ID: 'proj x', FIREBASE_API_KEY: 'AIza/test', FAMILY_ID: 'fam y' }) ===
    'https://firestore.googleapis.com/v1/projects/proj%20x/databases/(default)/documents/families/fam%20y/state/tv?key=AIza%2Ftest');

  const parsedOk = parseFirestoreSnapshot(firestoreDoc({ currentPageId: 'main', notes: 'hi' }, UPDATED_AT));
  check('hub parse Firestore doc: snapshot + updatedAt ISO',
    parsedOk && parsedOk.snapshot.currentPageId === 'main' && parsedOk.snapshot.notes === 'hi' &&
    parsedOk.updatedAt === new Date(UPDATED_AT).toISOString(), JSON.stringify(parsedOk));
  const parsedDouble = parseFirestoreSnapshot(JSON.stringify({
    fields: { json: { stringValue: '{"currentPageId":"main"}' }, updatedAt: { doubleValue: UPDATED_AT } }
  }));
  check('hub parse Firestore doc: doubleValue timestamp + missing updatedAt allowed',
    parsedDouble && parsedDouble.updatedAt === new Date(UPDATED_AT).toISOString() &&
    parseFirestoreSnapshot(JSON.stringify({ fields: { json: { stringValue: '{"x":1}' } } })).updatedAt === '');
  check('hub parse Firestore doc: malformed docs return null',
    parseFirestoreSnapshot('not json') === null && parseFirestoreSnapshot('{}') === null &&
    parseFirestoreSnapshot(JSON.stringify({ fields: {} })) === null &&
    parseFirestoreSnapshot(JSON.stringify({ fields: { json: { stringValue: '[]' } } })) === null &&
    parseFirestoreSnapshot(JSON.stringify({ fields: { json: { stringValue: '{oops' } } })) === null);

  /* ---------- 2. GET /hub.json: default snapshot + live calendar ---------- */
  const fDefault = mockFetch(async (url) => {
    if (url === SECRET_URL) return mockResponse(200, ICS_TEXT);
    throw new Error('unexpected fetch ' + url);
  });
  const resDef = await handleRequest(new Request('https://family-calendar.test/hub.json'),
    { SECRET_ICAL_URL: SECRET_URL }, { fetch: fDefault, now: NOW });
  const defText = await resDef.text();
  const def = JSON.parse(defText);
  check('hub route: GET /hub.json -> 200 default snapshot + live calendar',
    resDef.status === 200 && def.version === 1 && def.source === 'default' && def.snapshotUpdatedAt === '' &&
    def.generatedAt === NOW_ISO && def.calendarSource === 'worker' && def.calendarUpdatedAt === NOW_ISO &&
    def.calendar.length === 2 && def.calendarCount === 2 &&
    def.calendar[0] === 'Soccer practice - Tue, Dec 22 · 6:00 PM' && def.calendar[1] === 'Christmas Day - Fri, Dec 25' &&
    def.currentPageId === 'main' && def.claraStars === 37 && def.chores.length === 5,
    JSON.stringify({ status: resDef.status, cal: def.calendar, src: def.source }));
  check('hub route: CORS + JSON + 30s cache headers',
    resDef.headers.get('Access-Control-Allow-Origin') === '*' &&
    /application\/json/.test(resDef.headers.get('Content-Type') || '') &&
    /public/.test(resDef.headers.get('Cache-Control') || '') && /max-age=30/.test(resDef.headers.get('Cache-Control') || ''),
    resDef.headers.get('Cache-Control'));
  check('hub route: secret iCal URL never appears in the response, only one GET to Google',
    !defText.includes('secret-private-id') && !defText.includes('google.com') &&
    fDefault.calls.length === 1 && fDefault.calls[0].url === SECRET_URL && fDefault.calls[0].method === 'GET',
    JSON.stringify(fDefault.calls.map(c => c.url)));

  const fNothing = mockFetch(async () => { throw new Error('should not fetch'); });
  const resBare = await handleHubRequest(new Request('https://family-calendar.test/hub.json'),
    {}, { fetch: fNothing, now: NOW });
  const bare = await resBare.json();
  check('hub: no env -> default snapshot, empty calendar, no upstream calls',
    resBare.status === 200 && bare.source === 'default' && bare.calendar.length === 0 && bare.calendarCount === 0 &&
    bare.calendarSource === 'unavailable' && bare.calendarUpdatedAt === '' && fNothing.calls.length === 0);

  /* ---------- 3. Firestore snapshot merged + sanitized ---------- */
  const fSnap = mockFetch(async (url) => {
    if (url.indexOf('firestore.googleapis.com') !== -1) return mockResponse(200, firestoreDoc(parentSnapshot(), UPDATED_AT));
    if (url === SECRET_URL) return mockResponse(200, ICS_TEXT);
    throw new Error('unexpected fetch ' + url);
  });
  const resSnap = await handleRequest(new Request('https://family-calendar.test/hub.json'), ENV_FB, { fetch: fSnap, now: NOW });
  const snapText = await resSnap.text();
  const snap = JSON.parse(snapText);
  check('hub snapshot: 200 + Firestore source + timestamps',
    resSnap.status === 200 && snap.source === 'firestore' && snap.snapshotUpdatedAt === new Date(UPDATED_AT).toISOString() &&
    snap.generatedAt === NOW_ISO && snap.calendarSource === 'worker' && snap.calendar.length === 2,
    JSON.stringify({ status: resSnap.status, src: snap.source, cal: snap.calendar }));
  check('hub snapshot: theme incl. custom background image/overlay from parent state',
    snap.theme.bg === '0xE0F2F7FF' && snap.theme.accent === '0x0077B6FF' &&
    snap.theme.backgroundImage === 'https://example.com/family.jpg' && snap.theme.backgroundOverlay === 0.3,
    JSON.stringify(snap.theme));
  check('hub snapshot: page/widgets/layout/chores/stars/shopping/notes from parent state',
    snap.currentPageId === 'main' && snap.currentPage === 'Main hub' &&
    snap.widgets.join(',') === 'calendar,chores,clock,stars,notes,countdown,shopping' &&
    snap.layout.length === 7 && snap.layout.some(e => e.widget === 'clock' && e.col === 8 && e.row === 0) &&
    snap.layout.some(e => e.widget === 'stars') && snap.layout.some(e => e.widget === 'countdown') && snap.pages[0].layout.length === 7 &&
    snap.claraStars === 42 && snap.chores.length === 4 && snap.chores.includes('Dishes (waiting to rate)') &&
    !snap.chores.includes('Clean your room') && snap.shopping.includes('Bread') && snap.notes === 'Back to school Jan 4',
    JSON.stringify({ stars: snap.claraStars, chores: snap.chores, shop: snap.shopping, layout: snap.layout }));
  check('hub snapshot: photos filtered + slideshow + night dim hours from labels',
    snap.photos.join(',') === 'https://example.com/a.jpg,https://example.com/b.jpg' &&
    snap.slideshow.enabled === true && snap.slideshow.secondsPerPhoto === 12 &&
    snap.nightDim.enabled === true && snap.nightDim.startHour === 22 && snap.nightDim.endHour === 6,
    JSON.stringify({ photos: snap.photos, ss: snap.slideshow, nd: snap.nightDim }));
  check('hub snapshot: hostile/dollar fields stripped before TV',
    !('dollars' in snap) && !('rewards' in snap) && !('starValueDollars' in snap) && !('secret' in snap) &&
    snapText.indexOf('$') === -1 && !/starValue|STAR_VALUE|dollar/i.test(snapText) &&
    !snapText.includes('SECRET_ICAL_URL') && !snapText.includes('secret-private-id'),
    snapText.slice(0, 120));
  check('hub snapshot: Firestore REST via GET with project/family/key, Google via GET (read-only)',
    fSnap.calls.length === 2 && fSnap.calls.every(c => c.method === 'GET') &&
    fSnap.calls[0].url.indexOf('/projects/proj/databases/(default)/documents/families/fam/state/tv?key=AIzaTESTKEY123') !== -1 &&
    fSnap.calls[1].url === SECRET_URL, JSON.stringify(fSnap.calls.map(c => c.url)));

  /* ---------- 4. Firestore + calendar failure modes ---------- */
  const f404 = mockFetch(async (url) => {
    if (url.indexOf('firestore.googleapis.com') !== -1) return mockResponse(404, JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }));
    return mockResponse(200, ICS_TEXT);
  });
  const res404 = await handleHubRequest(new Request('https://family-calendar.test/hub.json'), ENV_FB, { fetch: f404, now: NOW });
  const d404 = await res404.json();
  check('hub snapshot: Firestore 404 -> default snapshot still 200 with live calendar',
    res404.status === 200 && d404.source === 'default' && d404.calendar.length === 2 && f404.calls.length === 2);

  const f403 = mockFetch(async (url) => {
    if (url.indexOf('firestore.googleapis.com') !== -1) return mockResponse(403, JSON.stringify({ error: { status: 'PERMISSION_DENIED' } }));
    return mockResponse(200, ICS_TEXT);
  });
  const res403 = await handleHubRequest(new Request('https://family-calendar.test/hub.json'), ENV_FB, { fetch: f403, now: NOW });
  const t403 = await res403.text();
  const d403 = JSON.parse(t403);
  check('hub snapshot: Firestore 403 -> 502 with firestore.rules hint, no key/secret leak',
    res403.status === 502 && /state\/tv/.test(d403.error) && /firestore\.rules/i.test(d403.error) &&
    !t403.includes('AIzaTESTKEY123') && !t403.includes('secret-private-id') && f403.calls.length === 1,
    t403);

  const f500 = mockFetch(async (url) => {
    if (url.indexOf('firestore.googleapis.com') !== -1) return mockResponse(500, 'boom secret-private-id AIzaTESTKEY123');
    return mockResponse(200, ICS_TEXT);
  });
  const res500 = await handleHubRequest(new Request('https://family-calendar.test/hub.json'), ENV_FB, { fetch: f500, now: NOW });
  const t500 = await res500.text();
  check('hub snapshot: Firestore 500 -> 502 generic, no leak',
    res500.status === 502 && /Could not read the TV snapshot/.test(t500) &&
    !t500.includes('AIzaTESTKEY123') && !t500.includes('secret-private-id'));

  for (const [label, body] of [
    ['bad JSON', 'not json'],
    ['missing json field', '{}'],
    ['json field not an object', JSON.stringify({ fields: { json: { stringValue: '[]' } } })]
  ]) {
    const fBad = mockFetch(async (url) => {
      if (url.indexOf('firestore.googleapis.com') !== -1) return mockResponse(200, body);
      return mockResponse(200, ICS_TEXT);
    });
    const resBad = await handleHubRequest(new Request('https://family-calendar.test/hub.json'), ENV_FB, { fetch: fBad, now: NOW });
    const tBad = await resBad.text();
    check('hub snapshot: malformed doc (' + label + ') -> 502 generic',
      resBad.status === 502 && /Could not read the TV snapshot/.test(tBad) && !tBad.includes('AIzaTESTKEY123'));
  }

  const fThrow = mockFetch(async (url) => {
    if (url.indexOf('firestore.googleapis.com') !== -1) throw new Error('boom ' + url + ' ' + SECRET_URL);
    return mockResponse(200, ICS_TEXT);
  });
  const resThrow = await handleHubRequest(new Request('https://family-calendar.test/hub.json'), ENV_FB, { fetch: fThrow, now: NOW });
  const tThrow = await resThrow.text();
  check('hub snapshot: Firestore throw -> 502 generic, no URL/key/secret leak',
    resThrow.status === 502 && /Could not read the TV snapshot/.test(tThrow) &&
    !tThrow.includes('AIzaTESTKEY123') && !tThrow.includes('secret-private-id') && !tThrow.includes('googleapis'));

  const fCalFail = mockFetch(async (url) => {
    if (url.indexOf('firestore.googleapis.com') !== -1) return mockResponse(200, firestoreDoc(parentSnapshot(), UPDATED_AT));
    return mockResponse(503, 'calendar down');
  });
  const resCalFail = await handleHubRequest(new Request('https://family-calendar.test/hub.json'), ENV_FB, { fetch: fCalFail, now: NOW });
  const dCalFail = await resCalFail.json();
  check('hub: calendar failure degrades gracefully (snapshot still served, calendar empty)',
    resCalFail.status === 200 && dCalFail.source === 'firestore' && dCalFail.calendar.length === 0 &&
    dCalFail.calendarCount === 0 && dCalFail.calendarSource === 'unavailable' && dCalFail.calendarUpdatedAt === '' &&
    dCalFail.claraStars === 42, JSON.stringify({ src: dCalFail.source, cal: dCalFail.calendarSource }));

  const fCalThrow = mockFetch(async (url) => {
    if (url.indexOf('firestore.googleapis.com') !== -1) return mockResponse(200, firestoreDoc(parentSnapshot(), UPDATED_AT));
    throw new Error('network ' + SECRET_URL);
  });
  const resCalThrow = await handleHubRequest(new Request('https://family-calendar.test/hub.json'), ENV_FB, { fetch: fCalThrow, now: NOW });
  const tCalThrow = await resCalThrow.text();
  const dCalThrow = JSON.parse(tCalThrow);
  check('hub: calendar throw degrades gracefully, no secret leak',
    resCalThrow.status === 200 && dCalThrow.calendar.length === 0 && dCalThrow.calendarSource === 'unavailable' &&
    !tCalThrow.includes('secret-private-id'));

  /* ---------- 5. method + route handling ---------- */
  const rOpt = await handleRequest(new Request('https://family-calendar.test/hub.json', { method: 'OPTIONS' }), ENV_FB, { fetch: fNothing, now: NOW });
  check('hub: OPTIONS /hub.json -> 204 + CORS, no upstream fetch',
    rOpt.status === 204 && rOpt.headers.get('Access-Control-Allow-Origin') === '*' && fNothing.calls.length === 0);
  const rPost = await handleRequest(new Request('https://family-calendar.test/hub.json', { method: 'POST' }), ENV_FB, { fetch: fNothing, now: NOW });
  check('hub: POST /hub.json rejected 405 (read-only), no upstream fetch',
    rPost.status === 405 && fNothing.calls.length === 0);

  const fPrefix = mockFetch(async (url) => {
    if (url === SECRET_URL) return mockResponse(200, ICS_TEXT);
    throw new Error('unexpected fetch ' + url);
  });
  const resPrefix = await handleRequest(new Request('https://family-calendar.test/family/hub.json'),
    { SECRET_ICAL_URL: SECRET_URL }, { fetch: fPrefix, now: NOW });
  check('hub: route matches nested /family/hub.json too', resPrefix.status === 200);

  /* ---------- 6. Firestore rules + parent publisher + Roku static checks ---------- */
  const rules = fs.readFileSync(path.join(root, 'firebase', 'firestore.rules'), 'utf8');
  const tvBlock = rules.match(/match \/state\/tv \{[\s\S]*?\}/);
  check('rules: state/tv is public read + parent write only',
    !!tvBlock && /allow read:\s*if true/.test(tvBlock[0]) && /allow write:\s*if isParent\(familyId\)/.test(tvBlock[0]),
    tvBlock && tvBlock[0]);
  check('rules: other state docs stay member-read + parent-write',
    /match \/state\/\{doc\} \{[\s\S]*?allow read: if isMember\(familyId\);[\s\S]*?allow write: if isParent\(familyId\);/.test(rules));

  const parentApp = fs.readFileSync(path.join(root, 'parent-app', 'app.js'), 'utf8');
  const parentHtml = fs.readFileSync(path.join(root, 'parent-app', 'index.html'), 'utf8');
  check('parent: debounced TV snapshot publisher uses shared hub JSON builder, live only',
    /function publishTv\(\)/.test(parentApp) && /if \(!live \|\| !HUBJ/.test(parentApp) &&
    /HUBJ\.buildHubJson\(state, \[\]/.test(parentApp) && /FB\.publishTvSnapshot\(snap\)/.test(parentApp) &&
    /setTimeout\(function\(\)\{/.test(parentApp));
  check('parent: hub-json.js loaded before firebase.js; grid.js loaded before hub-json.js; build-www copies grid.js',
    parentHtml.indexOf('shared/calendar.js') !== -1 &&
    parentHtml.indexOf('shared/hub-json.js') > parentHtml.indexOf('shared/calendar.js') &&
    parentHtml.indexOf('shared/hub-json.js') < parentHtml.indexOf('shared/firebase.js') &&
    parentHtml.indexOf('shared/grid.js') !== -1 &&
    parentHtml.indexOf('shared/grid.js') < parentHtml.indexOf('shared/hub-json.js') &&
    /sharedFiles = \[[^\]]*'grid\.js'/.test(fs.readFileSync(path.join(root, 'tools', 'build-www.js'), 'utf8')));
  check('parent: TV tab can manage slideshow photos + night dim times',
    /id="ss-photo"/.test(parentApp) && /id="ss-photo-add"/.test(parentApp) && /data-photo-del/.test(parentApp) &&
    /id="nd-start"/.test(parentApp) && /id="nd-end"/.test(parentApp));
  check('parent: TV tab has 10x7 grid editor (drag pointer events, corner resize, steppers, add/remove, bring to front)',
    /id="tvgrid"/.test(parentApp) && /function tvWireGrid/.test(parentApp) &&
    /addEventListener\('pointerdown'/.test(parentApp) && /addEventListener\('pointermove'/.test(parentApp) &&
    /addEventListener\('pointerup'/.test(parentApp) && /\.tvgresize/.test(parentApp) &&
    /data-act="w-"/.test(parentApp) && /data-act="front"/.test(parentApp) &&
    /Bring to front/.test(parentApp) && /data-add="/.test(parentApp) &&
    /window\.FamilyHubGrid/.test(parentApp) && /tvSaveLayout/.test(parentApp) &&
    /function endDrag[\s\S]*tvSaveLayout/.test(parentApp));
  check('parent: can edit Clara star amount anytime on child details page (demo + live)',
    /id="stars-set"/.test(parentApp) && /id="stars-save"/.test(parentApp) && /data-star-adj/.test(parentApp) &&
    /FH\.setStars\(state, n, me\)/.test(parentApp) && /FB\.setStars\(n\)/.test(parentApp) &&
    /function viewChild/.test(parentApp) && /tab='child'/.test(parentApp) && /home-clara/.test(parentApp));
  const css = fs.readFileSync(path.join(root, 'shared', 'theme.css'), 'utf8');
  check('theme.css: grid editor cards, resize handle, chips use theme vars',
    /\.tvgrid\{/.test(css) && /\.tvgcard\{/.test(css) && /\.tvgcard\.sel/.test(css) &&
    /\.tvgresize\{/.test(css) && /var\(--card\)/.test(css) && /var\(--accent\)/.test(css) && /aspect-ratio:16\/9/.test(css));
  check('parent: Family tab has season preset suggestion + background preview (Prompt 5)',
    /Background preview/.test(parentApp) && /id="bg-preview"/.test(parentApp) &&
    /' preset sel'/.test(parentApp) &&
    /\.bg-preview\{/.test(css) &&
    /suggestPresetKey/.test(parentApp));

  /* ---------- 6b. Firebase Hosting auto-update: web freshness + shell APK updater ---------- */
  const claraApp = fs.readFileSync(path.join(root, 'clara-app', 'app.js'), 'utf8');
  const claraHtml = fs.readFileSync(path.join(root, 'clara-app', 'index.html'), 'utf8');
  const updater = fs.readFileSync(path.join(root, 'shared', 'updater.js'), 'utf8');
  const buildWww = fs.readFileSync(path.join(root, 'tools', 'build-www.js'), 'utf8');
  const deployWeb = fs.readFileSync(path.join(root, 'tools', 'deploy-web.js'), 'utf8');
  const releaseApk = fs.readFileSync(path.join(root, 'tools', 'release-apk.js'), 'utf8');
  const fbJson = JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8'));
  const rc = JSON.parse(fs.readFileSync(path.join(root, '.firebaserc'), 'utf8'));
  const parentCap = JSON.parse(fs.readFileSync(path.join(root, 'parent-app', 'capacitor.config.json'), 'utf8'));
  const claraCap = JSON.parse(fs.readFileSync(path.join(root, 'clara-app', 'capacitor.config.json'), 'utf8'));
  check('hosting: firebase.json serves dist/web no-cache + .firebaserc points at family-hub-f1b11',
    fbJson.hosting.public === 'dist/web' && rc.projects.default === 'family-hub-f1b11' &&
    /no-cache/.test(JSON.stringify(fbJson.hosting.headers)) && /apk/.test(JSON.stringify(fbJson.hosting.headers)));
  check('updater: reloads on new version.json when resumed; native APK download verifies sha256 + handles install permission',
    /version\.json/.test(updater) && /visibilitychange/.test(updater) && /location\.reload\(\)/.test(updater) &&
    /updates\.json/.test(updater) && /downloadAndInstall/.test(updater) && /sha256/.test(updater) &&
    /ALLOW_UNKNOWN_SOURCES/.test(updater) && /openInstallSettings/.test(updater) &&
    !/starValueDollars|STAR_VALUE_CENTS|starValue\s*\(/.test(updater));
  check('updater: reads the published updates.json shape ({ apps: { parent, clara } }) written by release-apk.js',
    /data\.apps\s*&&\s*data\.apps\[appKey\]/.test(updater) &&
    /updates\.apps\[item\.meta\.key\]\s*=\s*entry/.test(releaseApk));
  check('updater: both apps load updater.js before app.js and have Check for updates on Family tab',
    /shared\/updater\.js/.test(parentHtml) && parentHtml.indexOf('shared/updater.js') < parentHtml.indexOf('app.js') &&
    /shared\/updater\.js/.test(claraHtml) && claraHtml.indexOf('shared/updater.js') < claraHtml.indexOf('app.js') &&
    /id="check-updates"/.test(parentApp) && /FamilyHubUpdater/.test(parentApp) &&
    /id="check-updates"/.test(claraApp) && /FamilyHubUpdater/.test(claraApp) &&
    /'updater\.js'/.test(buildWww));
  check('shell: Capacitor loads hosted parent + clara URLs from Firebase Hosting',
    parentCap.server && parentCap.server.url === 'https://family-hub-f1b11.web.app/parent/' &&
    claraCap.server && claraCap.server.url === 'https://family-hub-f1b11.web.app/clara/');
  check('shell: native updater plugin registered in both apps + install permission + versionCode >= 4',
    [['parent-app', 'parent'], ['clara-app', 'clara']].every(function (pair) {
      const base = path.join(root, pair[0], 'android', 'app', 'src', 'main');
      const main = fs.readFileSync(path.join(base, 'java', 'com', 'mcvay', 'familyhub', pair[1], 'MainActivity.java'), 'utf8');
      const plug = fs.readFileSync(path.join(base, 'java', 'com', 'mcvay', 'familyhub', pair[1], 'FamilyHubUpdatePlugin.java'), 'utf8');
      const man = fs.readFileSync(path.join(base, 'AndroidManifest.xml'), 'utf8');
      const gr = fs.readFileSync(path.join(root, pair[0], 'android', 'app', 'build.gradle'), 'utf8');
      return /registerPlugin\(FamilyHubUpdatePlugin\.class\)/.test(main) &&
        /@CapacitorPlugin\(name = "FamilyHubUpdate"\)/.test(plug) &&
        /public void downloadAndInstall/.test(plug) && /MessageDigest\.getInstance\("SHA-256"\)/.test(plug) &&
        /FileProvider\.getUriForFile/.test(plug) && /ACTION_VIEW/.test(plug) &&
        /REQUEST_INSTALL_PACKAGES/.test(man) && Number((/versionCode (\d+)/.exec(gr) || [])[1]) >= 4;
    }));
  check('release tools: deploy-web builds both apps + deploys Hosting; release-apk bumps code, hashes APK, writes updates.json',
    /firebase-tools deploy --only hosting/.test(deployWeb) && /build-www\.js/.test(deployWeb) && /version\.json/.test(deployWeb) &&
    /sha256/.test(releaseApk) && /updates\.json/.test(releaseApk) && /build-apks\.js/.test(releaseApk) &&
    /versionCode/.test(releaseApk) && /github\.com/.test(releaseApk) && /releases\/download/.test(releaseApk) &&
    /gh release/.test(releaseApk) && fs.existsSync(path.join(root, 'tools', 'watch-web.js')) &&
    /node tools\/deploy-web\.js|deploy-web\.js/.test(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')));

  const roku = path.join(root, 'roku-hub');
  const hubBrs = fs.readFileSync(path.join(roku, 'components', 'HubScene.brs'), 'utf8');
  const hubXml = fs.readFileSync(path.join(roku, 'components', 'HubScene.xml'), 'utf8');
  const taskBrs = fs.readFileSync(path.join(roku, 'components', 'FetchTask.brs'), 'utf8');
  const taskXml = fs.readFileSync(path.join(roku, 'components', 'FetchTask.xml'), 'utf8');
  check('roku: DATA_URL const is blank demo or an https /hub.json worker URL',
    /const DATA_URL = ""/.test(hubBrs) ||
    /const DATA_URL = "https:\/\/[A-Za-z0-9.-]+\/hub\.json"/.test(hubBrs));
  check('roku: Task node created, result observed, RUN on each fetch',
    /CreateObject\("roSGNode", "FetchTask"\)/.test(hubBrs) && /observeField\("result", "onFetchResult"\)/.test(hubBrs) &&
    /m\.task\.url = url/.test(hubBrs) && /m\.task\.control = "RUN"/.test(hubBrs));
  check('roku: Task component extends Task + async roUrlTransfer + timeout + status',
    /extends="Task"/.test(taskXml) && /<field id="url" type="string"/.test(taskXml) && /<field id="result" type="assocarray"/.test(taskXml) &&
    /m\.top\.functionName = "fetchData"/.test(taskBrs) && /CreateObject\("roUrlTransfer"\)/.test(taskBrs) &&
    /AsyncGetToString\(\)/.test(taskBrs) && /wait\(20000, port\)/.test(taskBrs) && /GetResponseCode\(\)/.test(taskBrs));
  check('roku: poll 60s, 15s clock tick, rotate timer + night shade node',
    /<Timer id="poll" duration="60" repeat="true"\/>/.test(hubXml) && /<Timer id="tick" duration="15" repeat="true"\/>/.test(hubXml) &&
    /<Timer id="rotate" duration="8" repeat="true"\/>/.test(hubXml) && /<Rectangle id="nightShade"/.test(hubXml));
  check('roku: repaints theme colors + custom background image/overlay',
    /m\.bg\.color = theme\.bg/.test(hubBrs) && /theme\.backgroundImage/.test(hubBrs) && /theme\.backgroundOverlay/.test(hubBrs) &&
    /theme\.accent/.test(hubBrs) && /theme\.card/.test(hubBrs) && /theme\.ink/.test(hubBrs));
  check('roku: renders widgets, calendar, stars, slideshow seconds, night dim',
    /raw\.calendar/.test(hubBrs) && /raw\.chores/.test(hubBrs) && /raw\.claraStars/.test(hubBrs) && /raw\.shopping/.test(hubBrs) &&
    /raw\.photos/.test(hubBrs) && /secondsPerPhoto/.test(hubBrs) && /function slideshowActive/.test(hubBrs) &&
    /sub onRotate/.test(hubBrs) && /function isNightTime/.test(hubBrs) && /m\.nightShade\.visible = nightOn/.test(hubBrs) &&
    !/\bdim\s*=/.test(hubBrs.replace(/^[ \t]*'.*$/gm, '')));
  check('roku: keeps last good data on fetch/parse errors + offline footer',
    /m\.offline = true/.test(hubBrs) && /offline - showing last data, retrying/.test(hubBrs) &&
    /parsed\.version = invalid and parsed\.generatedAt = invalid/.test(hubBrs));
  check('roku: 10x7 grid geometry + gridLayer replaces fixed cards/header',
    /const GRID_COLS = 10/.test(hubBrs) && /const GRID_ROWS = 7/.test(hubBrs) &&
    /const CELL_W = 128/.test(hubBrs) && /const CELL_H = 102/.test(hubBrs) &&
    /<Group id="gridLayer"\/>/.test(hubXml) && /<Group id="content">/.test(hubXml) &&
    !/id="card1"/.test(hubXml) && !/id="head1"/.test(hubXml) && !/id="body1"/.test(hubXml) &&
    !/id="starsLabel"/.test(hubXml) && !/id="pageTitle"/.test(hubXml));
  check('roku: dynamic widget pool renders layout positions/sizes with overlap order + adaptive text',
    /m\.gridLayer = m\.top\.findNode\("gridLayer"\)/.test(hubBrs) &&
    /CreateObject\("roSGNode", "Group"\)/.test(hubBrs) && /CreateObject\("roSGNode", "Rectangle"\)/.test(hubBrs) &&
    /CreateObject\("roSGNode", "Label"\)/.test(hubBrs) &&
    /function layoutForPage/.test(hubBrs) && /function sanitizeLayout/.test(hubBrs) && /function packLayout/.test(hubBrs) &&
    /(function|sub) renderPage/.test(hubBrs) && /(function|sub) drawWidget/.test(hubBrs) && /function maxLinesFor/.test(hubBrs) &&
    /c\.group\.translation = \[e\.col \* CELL_W \+ CARD_INSET, e\.row \* CELL_H \+ CARD_INSET\]/.test(hubBrs) &&
    /cw = e\.w \* CELL_W - CARD_GAP/.test(hubBrs) && /ch = e\.h \* CELL_H - CARD_GAP/.test(hubBrs) &&
    /for i = 0 to n - 1/.test(hubBrs) && /m\.pool\[i\]/.test(hubBrs) &&
    /e\.widget = "clock"/.test(hubBrs) && /formatTime12/.test(hubBrs) &&
    /raw\.layout/.test(hubBrs) && /packLayout\(wl, pid = "main"\)/.test(hubBrs));
  check('roku: demo/fallback data ships 10x7 layouts + clock/stars/countdown widgets + weather/planner support',
    /widget: "clock", col: 8, row: 0, w: 2, h: 2/.test(hubBrs) &&
    /widget: "stars", col: 8, row: 2, w: 2, h: 2/.test(hubBrs) &&
    /widget: "countdown", col: 2, row: 4, w: 3, h: 3/.test(hubBrs) &&
    /"weather"/.test(hubBrs) && /planner/.test(hubBrs) && /WeatherTask/.test(hubBrs) &&
    /countdownLine/.test(hubBrs) && /sanitizeTimersRoku/.test(hubBrs));

  // ---- Monster Pack v7 + notifications static checks ----
  const mpClaraHtml = fs.readFileSync(path.join(root, 'clara-app', 'index.html'), 'utf8');
  const mpClaraJs = fs.readFileSync(path.join(root, 'clara-app', 'app.js'), 'utf8');
  const mpParentHtml = fs.readFileSync(path.join(root, 'parent-app', 'index.html'), 'utf8');
  const mpParentJs = fs.readFileSync(path.join(root, 'parent-app', 'app.js'), 'utf8');
  const mpFirebaseJs = fs.readFileSync(path.join(root, 'shared', 'firebase.js'), 'utf8');
  const mpRulesTxt = fs.readFileSync(path.join(root, 'firebase', 'firestore.rules'), 'utf8');
  const mpBuildWww = fs.readFileSync(path.join(root, 'tools', 'build-www.js'), 'utf8');
  check('monster: catalog + assets bundled in shared/monsters',
    fs.existsSync(path.join(root, 'shared', 'monsters', 'catalog.json')) &&
    fs.existsSync(path.join(root, 'shared', 'monsters', 'monster-avatar.js')) &&
    fs.existsSync(path.join(root, 'shared', 'monsters', 'monster-animations.css')) &&
    fs.existsSync(path.join(root, 'shared', 'monsters', 'monsters', 'pip.svg')) &&
    fs.existsSync(path.join(root, 'shared', 'monsters', 'items', 'hats', 'party-hat.svg')) &&
    fs.existsSync(path.join(root, 'shared', 'monsters', 'items', 'fitted', 'pip', 'party-hat.svg')) &&
    fs.existsSync(path.join(root, 'shared', 'monsters', 'items', 'hats', 'party-hat.png')) &&
    !fs.existsSync(path.join(root, 'shared', 'monsters', 'monsters', 'colors')) &&
    !fs.existsSync(path.join(root, 'shared', 'monsters', 'items', 'fitted', 'pip', 'party-hat.png')));
  check('monster: catalog has 4 monsters, 60 items, 12 colors, stars only',
    (() => {
      const c = JSON.parse(fs.readFileSync(path.join(root, 'shared', 'monsters', 'catalog.json'), 'utf8'));
      return c.monsters.length === 4 && c.colors.length === 12 && c.items.length === 60 &&
        c.items.every(i => typeof i.price_stars === 'number') && !/price_usd|priceDollars/.test(JSON.stringify(c));
    })());
  check('monster: Clara nav replaces Calendar with Monster tab; no calendar script/view',
    /'monster'/.test(mpClaraJs) && !/'calendar'/.test(mpClaraJs) && !/viewCalendar|calClient|calState/.test(mpClaraJs) &&
    !/calendar\.js/.test(mpClaraHtml) && /monster-avatar\.js/.test(mpClaraHtml) && /monster-animations\.css/.test(mpClaraHtml));
  check('monster: Clara Monster tab has stage, pickers, wardrobe, shop, Ask, animation triggers',
    /function viewMonster/.test(mpClaraJs) && /MonsterAvatar\.mount/.test(mpClaraJs) &&
    /mon-pick/.test(mpClaraJs) && /col-pick/.test(mpClaraJs) && /data-req=/.test(mpClaraJs) &&
    /data-wear=/.test(mpClaraJs) && /data-takeoff=/.test(mpClaraJs) &&
    /pendingCue='wave'/.test(mpClaraJs) && /cue='clap'/.test(mpClaraJs) && /cue='dance'/.test(mpClaraJs) &&
    /pendingCue='spin'/.test(mpClaraJs) && /h>=20\?'sleep'/.test(mpClaraJs));
  check('monster: parent app loads monster assets + Rewards has item prices/hide/gift',
    /monster-avatar\.js/.test(mpParentHtml) && /monster-animations\.css/.test(mpParentHtml) &&
    /function loadMonsterCatalog/.test(mpParentJs) && /data-gift=/.test(mpParentJs) &&
    /data-price-save=/.test(mpParentJs) && /data-hide=/.test(mpParentJs) &&
    /data-reward-back=/.test(mpParentJs) && /starValueDollars/.test(mpParentJs));
  check('monster: no dollar values or pricing helpers in Clara app or monster runtime',
    !/starValueDollars|STAR_VALUE_CENTS|parent value|\$\s*\d/.test(mpClaraJs + mpClaraHtml) &&
    !/starValueDollars|STAR_VALUE_CENTS|\$\s*\d/.test(fs.readFileSync(path.join(root, 'shared', 'monsters', 'monster-avatar.js'), 'utf8')) &&
    !/price_usd|priceDollars|\$\s*\d/.test(fs.readFileSync(path.join(root, 'shared', 'monsters', 'catalog.json'), 'utf8')));
  check('monster: core + firebase persistence + rules (kid equips owned only, parent shop)',
    /defaultAvatar/.test(fs.readFileSync(path.join(root, 'shared', 'core.js'), 'utf8')) &&
    /function setAvatar/.test(mpFirebaseJs) && /function giftItem/.test(mpFirebaseJs) &&
    /function sendBackRewardRequest/.test(mpFirebaseJs) && /function saveShop/.test(mpFirebaseJs) &&
    /state\/shop|doc\('shop'\)/.test(mpFirebaseJs) &&
    /function kidAvatarOk/.test(mpRulesTxt) && /equippedOwned/.test(mpRulesTxt) &&
    /doc == 'profile' && kidAvatarOk/.test(mpRulesTxt) &&
    /copyDirRecursive/.test(mpBuildWww) && /monsters/.test(mpBuildWww));
  check('monster: build-www copies shared/monsters + shared/notify.js',
    /sharedFiles\s*=\s*\[[^\]]*'notify\.js'/.test(mpBuildWww) && /shared', 'monsters'/.test(mpBuildWww));

  // ---- Push notifications static checks ----
  const ntNotifyJs = fs.readFileSync(path.join(root, 'shared', 'notify.js'), 'utf8');
  const ntWorkerJs = fs.readFileSync(path.join(root, 'notifications-worker', 'worker.js'), 'utf8');
  const ntWrangler = fs.readFileSync(path.join(root, 'notifications-worker', 'wrangler.toml'), 'utf8');
  const ntParentJs = mpParentJs;
  const ntClaraJs = mpClaraJs;
  const ntParentGs = JSON.parse(fs.readFileSync(path.join(root, 'parent-app', 'android', 'app', 'google-services.json'), 'utf8'));
  const ntClaraGs = JSON.parse(fs.readFileSync(path.join(root, 'clara-app', 'android', 'app', 'google-services.json'), 'utf8'));
  const ntParentPkg = JSON.parse(fs.readFileSync(path.join(root, 'parent-app', 'package.json'), 'utf8'));
  const ntClaraPkg = JSON.parse(fs.readFileSync(path.join(root, 'clara-app', 'package.json'), 'utf8'));
  const ntParentLock = JSON.parse(fs.readFileSync(path.join(root, 'parent-app', 'package-lock.json'), 'utf8'));
  const ntClaraLock = JSON.parse(fs.readFileSync(path.join(root, 'clara-app', 'package-lock.json'), 'utf8'));
  const ntParentManifest = fs.readFileSync(path.join(root, 'parent-app', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  const ntClaraManifest = fs.readFileSync(path.join(root, 'clara-app', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  const ntBuildApks = fs.readFileSync(path.join(root, 'tools', 'build-apks.js'), 'utf8');
  function gsHasPkg(gs, pkg) {
    return (gs.client || []).some(c => c.client_info && c.client_info.android_client_info &&
      c.client_info.android_client_info.package_name === pkg);
  }
  check('notify: worker + wrangler cron + env vars exist, no hardcoded secrets',
    fs.existsSync(path.join(root, 'notifications-worker', 'wrangler.toml')) &&
    /crons\s*=\s*\["\*\/5 \* \* \* \*"\]/.test(ntWrangler) &&
    /FIREBASE_SERVICE_ACCOUNT/.test(ntWrangler) && /FIREBASE_PROJECT_ID/.test(ntWrangler) &&
    !/private_key|BEGIN PRIVATE KEY/.test(ntWrangler) &&
    /https:\/\/fcm\.googleapis\.com\/v1\/projects/.test(ntWorkerJs) &&
    /messages:send/.test(ntWorkerJs) && /accounts:lookup/.test(ntWorkerJs) &&
    /EVENT_ROLES/.test(ntWorkerJs) && /handleCron/.test(ntWorkerJs) && /inQuiet/.test(ntWorkerJs));
  check('notify: worker only sends stars, never dollar values / starValueDollars',
    !/starValueDollars|STAR_VALUE_CENTS|price_usd|priceDollars|\$\s*\d|\bdollar/i.test(ntWorkerJs.replace(/Never stores or sends dollar values[^\n]*/g, '')));
  check('notify: firebase adapter has settings/device/notify + state listener + seed',
    /function saveNotifications/.test(mpFirebaseJs) && /function registerDevice/.test(mpFirebaseJs) &&
    /function removeDevice/.test(mpFirebaseJs) && /function notify\(/.test(mpFirebaseJs) &&
    /doc\('notifications'\)\.onSnapshot/.test(mpFirebaseJs) &&
    /doc\('notifications'\), clean\(seed\.notifications\)/.test(mpFirebaseJs));
  check('notify: firestore.rules guard devices (parent read, own token write) + settings parent-only',
    /match \/devices\/\{token\}/.test(mpRulesTxt) &&
    /request\.resource\.data\.uid == request\.auth\.uid/.test(mpRulesTxt) &&
    /request\.resource\.data\.role in \['parent', 'kid'\]/.test(mpRulesTxt) &&
    /resource\.data\.uid == request\.auth\.uid/.test(mpRulesTxt) &&
    /match \/state\/\{doc\}[\s\S]*?allow write: if isParent\(familyId\)/.test(mpRulesTxt));
  check('notify: client wrapper supports native plugin, token register, tap routing, no-op in browser',
    /FamilyHubNotify/.test(ntNotifyJs) && /PushNotifications/.test(ntNotifyJs) &&
    /requestPermissions/.test(ntNotifyJs) && /pushNotificationActionPerformed/.test(ntNotifyJs) &&
    /registerCb/.test(ntNotifyJs) && /isNativePlatform/.test(ntNotifyJs) &&
    /notify\.js/.test(mpParentHtml) && /notify\.js/.test(mpClaraHtml));
  check('notify: parent Family tab card has per-event modes, quiet hours, digest, reminder, tz, save, test',
    /function notifyCard/.test(ntParentJs) && /function wireNotifications/.test(ntParentJs) &&
    /data-nt-event=/.test(ntParentJs) && /nt-q-start/.test(ntParentJs) && /nt-q-end/.test(ntParentJs) &&
    /nt-digest/.test(ntParentJs) && /nt-remind/.test(ntParentJs) && /nt-tz/.test(ntParentJs) &&
    /nt-save/.test(ntParentJs) && /nt-test/.test(ntParentJs) && /saveNotifications/.test(ntParentJs) &&
    /FB\.notify\('test'/.test(ntParentJs) && /notifyCard\(\)/.test(ntParentJs));
  check('notify: triggers wired after live chore/reward writes (kid + parent)',
    /notify\('choreSubmitted'/.test(ntClaraJs) && /notify\('rewardRequested'/.test(ntClaraJs) &&
    /notify\('choreApproved'/.test(ntParentJs) && /notify\('choreSentBack'/.test(ntParentJs) &&
    /notify\('rewardApproved'/.test(ntParentJs) &&
    /notifyStarted/.test(ntParentJs) && /notifyStarted/.test(ntClaraJs) &&
    /registerDevice/.test(ntParentJs) && /registerDevice/.test(ntClaraJs));
  check('notify: Android shells have push plugin, POST_NOTIFICATIONS, google-services.json per package',
    ntParentPkg.dependencies['@capacitor/push-notifications'] && ntClaraPkg.dependencies['@capacitor/push-notifications'] &&
    ntParentLock.packages['node_modules/@capacitor/push-notifications'] &&
    ntClaraLock.packages['node_modules/@capacitor/push-notifications'] &&
    /POST_NOTIFICATIONS/.test(ntParentManifest) && /POST_NOTIFICATIONS/.test(ntClaraManifest) &&
    /com\.google\.gms\.google-services/.test(fs.readFileSync(path.join(root, 'parent-app', 'android', 'app', 'build.gradle'), 'utf8')) &&
    /com\.google\.gms\.google-services/.test(fs.readFileSync(path.join(root, 'clara-app', 'android', 'app', 'build.gradle'), 'utf8')) &&
    gsHasPkg(ntParentGs, 'com.mcvay.familyhub.parent') && gsHasPkg(ntParentGs, 'com.mcvay.familyhub.clara') &&
    gsHasPkg(ntClaraGs, 'com.mcvay.familyhub.clara') && gsHasPkg(ntClaraGs, 'com.mcvay.familyhub.parent') &&
    /push-notifications/.test(fs.readFileSync(path.join(root, 'parent-app', 'android', 'capacitor.settings.gradle'), 'utf8')) &&
    /push-notifications/.test(fs.readFileSync(path.join(root, 'clara-app', 'android', 'capacitor.settings.gradle'), 'utf8')) &&
    /'push-notifications'/.test(ntBuildApks));
  check('notify: firebase.json points Firestore rules at firebase/firestore.rules',
    (() => {
      const fj = JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8'));
      return fj.firestore && fj.firestore.rules === 'firebase/firestore.rules';
    })());
  check('permissions: shells show foreground alerts and declare notification + location + opt-in background location service',
    [parentCap, claraCap].every(function (cap) {
      const po = cap.plugins && cap.plugins.PushNotifications && cap.plugins.PushNotifications.presentationOptions;
      return Array.isArray(po) && po.indexOf('alert') >= 0 && po.indexOf('sound') >= 0 && po.indexOf('badge') >= 0;
    }) &&
    [ntParentManifest, ntClaraManifest].every(function (man) {
      return /ACCESS_FINE_LOCATION/.test(man) && /ACCESS_COARSE_LOCATION/.test(man) &&
        /ACCESS_BACKGROUND_LOCATION/.test(man) &&
        /android\.permission\.FOREGROUND_SERVICE"/.test(man) &&
        /android\.permission\.FOREGROUND_SERVICE_LOCATION"/.test(man) &&
        /android:name="\.LocationSharingService"/.test(man) &&
        /android:foregroundServiceType="location"/.test(man) &&
        !/RECEIVE_BOOT_COMPLETED/.test(man) && !/BOOT_COMPLETED/.test(man) &&
        /com\.google\.firebase\.messaging\.default_notification_icon/.test(man) &&
        /com\.google\.firebase\.messaging\.default_notification_color/.test(man) &&
        /com\.google\.firebase\.messaging\.default_notification_channel_id/.test(man) &&
        /android:value="family_hub"/.test(man);
    }));
  check('permissions: notification icon, native channel + settings plugin registered in both shells',
    [['parent-app', 'parent'], ['clara-app', 'clara']].every(function (pair) {
      const base = path.join(root, pair[0], 'android', 'app', 'src', 'main');
      const iconPath = path.join(base, 'res', 'drawable', 'ic_stat_family_hub.xml');
      const main = fs.readFileSync(path.join(base, 'java', 'com', 'mcvay', 'familyhub', pair[1], 'MainActivity.java'), 'utf8');
      const plug = fs.readFileSync(path.join(base, 'java', 'com', 'mcvay', 'familyhub', pair[1], 'FamilyHubPermissionsPlugin.java'), 'utf8');
      return fs.existsSync(iconPath) && /<vector/.test(fs.readFileSync(iconPath, 'utf8')) &&
        /registerPlugin\(FamilyHubPermissionsPlugin\.class\)/.test(main) &&
        /new NotificationChannel\("family_hub"/.test(main) &&
        /@CapacitorPlugin\(name = "FamilyHubPermissions"\)/.test(plug) &&
        /public void openNotificationSettings/.test(plug) &&
        /public void openLocationSettings/.test(plug) &&
        /public void openAppSettings/.test(plug);
    }));
  const permJs = fs.readFileSync(path.join(root, 'shared', 'permissions.js'), 'utf8');
  check('permissions: shared helper + notify wrapper expose permission state, retry, settings + status text',
    /openNotificationSettings/.test(permJs) && /openLocationSettings/.test(permJs) &&
    /openAppSettings/.test(permJs) && /locationErrorText/.test(permJs) &&
    /checkLocationPermission/.test(permJs) && /onReturn/.test(permJs) &&
    /FamilyHubLocation/.test(permJs) && /backgroundSupported/.test(permJs) &&
    /locationStatus/.test(permJs) && /startBackgroundLocation/.test(permJs) &&
    /stopBackgroundLocation/.test(permJs) && /requestBackgroundLocation/.test(permJs) &&
    /checkPermissions/.test(ntNotifyJs) && /requestPermission/.test(ntNotifyJs) &&
    /statusText/.test(ntNotifyJs) && /registrationError/.test(ntNotifyJs) &&
    /'permissions\.js'/.test(mpBuildWww) &&
    /shared\/permissions\.js/.test(mpParentHtml) && /shared\/permissions\.js/.test(mpClaraHtml) &&
    mpParentHtml.indexOf('shared/permissions.js') < mpParentHtml.indexOf('app.js') &&
    mpClaraHtml.indexOf('shared/permissions.js') < mpClaraHtml.indexOf('app.js'));
  check('permissions: parent + Clara cards show notification + location permission state and settings/retry buttons',
    /nt-allow/.test(ntParentJs) && /nt-open-settings/.test(ntParentJs) && /nt-perm/.test(ntParentJs) &&
    /nt-allow/.test(ntClaraJs) && /nt-open-settings/.test(ntClaraJs) && /nt-perm/.test(ntClaraJs) &&
    /clara-notify-card/.test(ntClaraJs) &&
    /loc-share-start/.test(ntParentJs) && /loc-open-settings/.test(ntParentJs) && /loc-perm/.test(ntParentJs) &&
    /loc-share-start/.test(ntClaraJs) && /loc-open-settings/.test(ntClaraJs) && /loc-perm/.test(ntClaraJs) &&
    /locStatus/.test(ntParentJs) && /locStatus/.test(ntClaraJs) &&
    /locationErrorText/.test(ntParentJs) && /locationErrorText/.test(ntClaraJs));
  check('background location: native foreground service + plugin registered in both shells (app-private refresh token, Stop action)',
    [['parent-app', 'parent'], ['clara-app', 'clara']].every(function (pair) {
      const base = path.join(root, pair[0], 'android', 'app', 'src', 'main', 'java', 'com', 'mcvay', 'familyhub', pair[1]);
      const main = fs.readFileSync(path.join(base, 'MainActivity.java'), 'utf8');
      const plug = fs.readFileSync(path.join(base, 'FamilyHubLocationPlugin.java'), 'utf8');
      const svc = fs.readFileSync(path.join(base, 'LocationSharingService.java'), 'utf8');
      return new RegExp('^package com\\.mcvay\\.familyhub\\.' + pair[1] + ';').test(plug) &&
        new RegExp('^package com\\.mcvay\\.familyhub\\.' + pair[1] + ';').test(svc) &&
        /registerPlugin\(FamilyHubLocationPlugin\.class\)/.test(main) &&
        /@CapacitorPlugin\([\s\S]*name = "FamilyHubLocation"/.test(plug) &&
        /public void start\(/.test(plug) && /public void stop\(/.test(plug) &&
        /public void getStatus\(/.test(plug) && /public void requestBackgroundLocation\(/.test(plug) &&
        /ACTION_APPLICATION_DETAILS_SETTINGS/.test(plug) &&
        /ACCESS_BACKGROUND_LOCATION/.test(plug) && /backgroundLocation/.test(plug) &&
        /class LocationSharingService extends Service/.test(svc) &&
        /startForeground\(/.test(svc) && /FOREGROUND_SERVICE_TYPE_LOCATION/.test(svc) &&
        /family_hub_location/.test(svc) && /Stop sharing/.test(svc) &&
        /securetoken\.googleapis\.com/.test(svc) && /documents:commit/.test(svc) &&
        /LocationManager/.test(svc) && /INTERVAL_MS = 5L/.test(svc) && /START_STICKY/.test(svc) &&
        /getSharedPreferences\(PREFS/.test(svc) && /K_REFRESH_TOKEN/.test(svc) &&
        /"sharing"/.test(svc) && /booleanValue/.test(svc) &&
        /fields\.put\("lat"/.test(svc) && /fields\.put\("lon"/.test(svc) &&
        /fields\.put\("accuracy"/.test(svc) && /fields\.put\("updatedAt"/.test(svc) &&
        /fields\.put\("name"/.test(svc) && /fields\.put\("role"/.test(svc) &&
        !/fields\.put\("refreshToken"/.test(svc) &&
        !/fields\.put\("idToken"/.test(svc);
    }));
  check('background location: opt-in flow + background status UI wired in parent + Clara (no auto-start)',
    [ntParentJs, ntClaraJs].every(function (js) {
      return /loc-bg-enable/.test(js) && /loc-bg-status/.test(js) &&
        /Enable background/.test(js) && /Allow all the time/.test(js) &&
        /backgroundSupported/.test(js) && /startBackgroundLocation/.test(js) &&
        /stopBackgroundLocation/.test(js) && /locationStatus/.test(js) &&
        /requestBackgroundLocation/.test(js) && /nativeLocationConfig/.test(js) &&
        /fh_loc_share/.test(js) && /fh_loc_bg/.test(js) &&
        /function restoreLocationSharing/.test(js) && /function enableBackgroundLocation/.test(js) &&
        /function startBackgroundFlow/.test(js) && /function syncNativeLocationStatus/.test(js);
    }));

  function walk(dir) {
    let out = [];
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) out = out.concat(walk(p));
      else out.push(p);
    }
    return out;
  }
  const rokuTextFiles = walk(roku).filter(f => /\.(brs|xml|json)$/i.test(f) || path.basename(f) === 'manifest');
  const offenders = rokuTextFiles.filter(f => {
    const txt = fs.readFileSync(f, 'utf8');
    return /\$|starValueDollars|STAR_VALUE_CENTS|starValue\s*\(/i.test(txt);
  });
  check('roku: no dollar values or pricing helpers anywhere in channel files',
    offenders.length === 0, offenders.map(f => path.relative(root, f)).join(', '));
} catch (e) {
  fail++;
  console.log('FAIL unexpected error', e && (e.stack || e));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exit(1);
