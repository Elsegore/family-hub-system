/* Run: node tests/calendar.test.mjs
   Tests the Cloudflare calendar worker (iCal parsing + RRULE expansion +
   HTTP handler), the shared calendar client, and the hub JSON builder.
   No network: upstream Google fetch is mocked. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { parseIcs, zonedToUtcMs } from '../calendar-worker/ics.js';
import { handleRequest } from '../calendar-worker/worker.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const CAL = require('../shared/calendar.js');
const HUB = require('../shared/hub-json.js');
const FH = require('../shared/core.js');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, detail === undefined ? '' : detail); }
}
function ics(events) {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//FamilyHubTest//EN', 'X-WR-TIMEZONE:America/Chicago',
    ...events, 'END:VCALENDAR'].join('\r\n');
}
function ev(lines) { return ['BEGIN:VEVENT', ...lines, 'END:VEVENT'].join('\r\n'); }
const NOW = Date.UTC(2026, 11, 22, 12, 0, 0); // Tue Dec 22 2026, 6:00 AM Chicago

/* ---------- 1. weekly RRULE ---------- */
const weeklyIcs = ics([ev([
  'UID:weekly-1', 'SUMMARY:Soccer practice',
  'DTSTART;TZID=America/Chicago:20261201T180000',
  'DTEND;TZID=America/Chicago:20261201T190000',
  'RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=10'
])]);
const wr = parseIcs(weeklyIcs, { now: NOW, days: 30 });
check('weekly: timezone from X-WR-TIMEZONE', wr.timezone === 'America/Chicago', wr.timezone);
check('weekly: 5 occurrences in next 30 days (Dec 22, 29, Jan 5, 12, 19)', wr.events.length === 5, wr.events.map(e => e.start));
check('weekly: occurrences are 7 days apart', wr.events.every((e, i) => i === 0 || Date.parse(e.start) - Date.parse(wr.events[i - 1].start) === 7 * 86400000));
check('weekly: 6 PM Chicago = midnight UTC next day', wr.events[0].start === '2026-12-23T00:00:00.000Z', wr.events[0].start);
check('weekly: first when label', wr.events[0].when === 'Tue, Dec 22 · 6:00 PM', wr.events[0].when);
check('weekly: next-year when includes year', wr.events[2].when === 'Tue, Jan 5, 2027 · 6:00 PM', wr.events[2].when);
check('weekly: marked recurring', wr.events.every(e => e.recurring === true));
check('weekly: title + allDay flag', wr.events[0].title === 'Soccer practice' && wr.events[0].allDay === false);

/* weekly BYDAY with multiple weekdays, no COUNT */
const mwf = parseIcs(ics([ev([
  'UID:mwf', 'SUMMARY:School drop-off', 'DTSTART;TZID=America/Chicago:20261201T080000',
  'DTEND;TZID=America/Chicago:20261201T083000', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR'
])]), { now: NOW, days: 30 });
const mwfDays = mwf.events.map(e => e.when.split(',')[0]);
check('weekly BYDAY=MO,WE,FR: only Mon/Wed/Fri', mwf.events.length > 8 && mwfDays.every(d => ['Mon', 'Wed', 'Fri'].includes(d)), mwfDays.join(','));
check('weekly BYDAY: sorted and unique', mwf.events.every((e, i) => i === 0 || Date.parse(e.start) > Date.parse(mwf.events[i - 1].start)));
check('weekly BYDAY: 8:00 AM Chicago = 14:00Z', mwf.events[0].start === '2026-12-23T14:00:00.000Z', mwf.events[0].start);

/* ---------- 2. all-day + multi-day ---------- */
const allDay = parseIcs(ics([
  ev(['UID:christmas', 'SUMMARY:Christmas Day', 'DTSTART;VALUE=DATE:20261225', 'DTEND;VALUE=DATE:20261226']),
  ev(['UID:trip', 'SUMMARY:Winter trip', 'DTSTART;VALUE=DATE:20261230', 'DTEND;VALUE=DATE:20270102']),
  ev(['UID:nye', 'SUMMARY:Party', 'DTSTART;TZID=America/Chicago:20261231T200000', 'DTEND;TZID=America/Chicago:20261231T235900'])
]), { now: NOW, days: 30 });
check('all-day: events parsed', allDay.events.length === 3, allDay.events.length);
const xmas = allDay.events.find(e => e.title === 'Christmas Day');
check('all-day: date start/end, allDay flag, when', xmas && xmas.start === '2026-12-25' && xmas.end === '2026-12-26' && xmas.allDay === true && xmas.when === 'Fri, Dec 25', JSON.stringify(xmas));
const trip = allDay.events.find(e => e.title === 'Winter trip');
check('all-day multi-day: range label', trip && trip.when === 'Wed, Dec 30 – Jan 1, 2027', trip && trip.when);
check('all-day sorts before timed on the same day', allDay.events[1].title === 'Winter trip' && allDay.events[2].title === 'Party', allDay.events.map(e => e.title));

/* ---------- 3. EXDATE, RECURRENCE-ID override + cancelled override ---------- */
const exceptions = parseIcs(ics([
  ev([
    'UID:ex-1', 'SUMMARY:Soccer', 'DTSTART;TZID=America/Chicago:20261202T170000',
    'DTEND;TZID=America/Chicago:20261202T180000', 'RRULE:FREQ=WEEKLY;BYDAY=WE',
    'EXDATE;TZID=America/Chicago:20261230T170000'
  ]),
  ev([
    'UID:ex-1', 'RECURRENCE-ID;TZID=America/Chicago:20261223T170000', 'SUMMARY:Soccer moved',
    'DTSTART;TZID=America/Chicago:20261224T100000', 'DTEND;TZID=America/Chicago:20261224T110000'
  ]),
  ev([
    'UID:ex-1', 'RECURRENCE-ID;TZID=America/Chicago:20270113T170000', 'STATUS:CANCELLED',
    'DTSTART;TZID=America/Chicago:20270113T170000', 'DTEND;TZID=America/Chicago:20270113T180000'
  ])
]), { now: NOW, days: 30 });
const exTitles = exceptions.events.map(e => e.title + '@' + e.start);
check('EXDATE removes Dec 30', !exceptions.events.some(e => e.start === '2026-12-30T23:00:00.000Z'), exTitles.join(' | '));
check('RECURRENCE-ID moves Dec 23 to Dec 24 10 AM', exceptions.events[0].title === 'Soccer moved' && exceptions.events[0].start === '2026-12-24T16:00:00.000Z', exTitles[0]);
check('cancelled override removes Jan 13', !exceptions.events.some(e => e.start.startsWith('2027-01-14')), exTitles.join(' | '));
check('exceptions leave 3 instances (Dec 24, Jan 6, Jan 20)', exceptions.events.length === 3 &&
  exceptions.events.map(e => e.start).join(',') === '2026-12-24T16:00:00.000Z,2027-01-06T23:00:00.000Z,2027-01-20T23:00:00.000Z',
  exceptions.events.map(e => e.start).join(','));

/* ---------- 4. DAILY + INTERVAL + COUNT, UNTIL ---------- */
const daily = parseIcs(ics([ev([
  'UID:daily-1', 'SUMMARY:Water plants', 'DTSTART;TZID=America/Chicago:20261218T090000',
  'DTEND;TZID=America/Chicago:20261218T091500', 'RRULE:FREQ=DAILY;INTERVAL=2;COUNT=5'
])]), { now: NOW, days: 30 });
check('daily INTERVAL=2 COUNT=5: Dec 22, 24, 26 in window', daily.events.length === 3 &&
  daily.events.map(e => e.when.split(' · ')[0].slice(5)).join('|') === 'Dec 22|Dec 24|Dec 26', daily.events.map(e => e.when).join('|'));

const until = parseIcs(ics([ev([
  'UID:until-1', 'SUMMARY:Standup', 'DTSTART;TZID=America/Chicago:20261201T090000',
  'DTEND;TZID=America/Chicago:20261201T093000', 'RRULE:FREQ=WEEKLY;UNTIL=20270105T000000Z'
])]), { now: NOW, days: 30 });
check('UNTIL stops before Jan 5 occurrence', until.events.length === 2 && until.events.every(e => e.when.startsWith('Tue, Dec')), until.events.map(e => e.when).join(' | '));

/* ---------- 5. MONTHLY / YEARLY / BYSETPOS ---------- */
const monthly = parseIcs(ics([
  ev(['UID:m-2tu', 'SUMMARY:Book club', 'DTSTART;TZID=America/Chicago:20261208T190000',
    'DTEND;TZID=America/Chicago:20261208T200000', 'RRULE:FREQ=MONTHLY;BYDAY=2TU']),
  ev(['UID:m-last', 'SUMMARY:Payday', 'DTSTART;VALUE=DATE:20261231', 'DTEND;VALUE=DATE:20270101',
    'RRULE:FREQ=MONTHLY;BYMONTHDAY=-1'])
]), { now: NOW, days: 30 });
check('monthly 2TU: Jan 12 2027 in window, Dec 8 before window', monthly.events.length === 2 &&
  monthly.events.some(e => e.title === 'Book club' && e.start === '2027-01-13T01:00:00.000Z'), monthly.events.map(e => e.title + '@' + e.start).join(' | '));
check('monthly BYMONTHDAY=-1: Dec 31 in window, Jan 31 outside', monthly.events.some(e => e.title === 'Payday' && e.start === '2026-12-31') &&
  !monthly.events.some(e => e.start === '2027-01-31'));

const yearly = parseIcs(ics([
  ev(['UID:y-1', 'SUMMARY:Anniversary', 'DTSTART;VALUE=DATE:20200115', 'DTEND;VALUE=DATE:20200116', 'RRULE:FREQ=YEARLY']),
  ev(['UID:y-2', 'SUMMARY:Old yearly', 'DTSTART;VALUE=DATE:20200116', 'DTEND;VALUE=DATE:20200117', 'RRULE:FREQ=YEARLY;UNTIL=20261231'])
]), { now: NOW, days: 30 });
check('yearly: Jan 15 2027 included, UNTIL 2026 excluded', yearly.events.length === 1 && yearly.events[0].title === 'Anniversary' && yearly.events[0].start === '2027-01-15', yearly.events.map(e => e.title + '@' + e.start).join(' | '));

const setpos = parseIcs(ics([ev([
  'UID:setpos', 'SUMMARY:Last weekday', 'DTSTART;VALUE=DATE:20261231', 'DTEND;VALUE=DATE:20270101',
  'RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1'
])]), { now: NOW, days: 60 });
check('BYSETPOS=-1: last weekday Dec 31 + Jan 29 (60-day window)', setpos.events.length === 2 && setpos.events[0].start === '2026-12-31' && setpos.events[1].start === '2027-01-29', setpos.events.map(e => e.start).join(','));

/* ---------- 6. unfolding, escapes, DURATION, window, DST ---------- */
const miscIcs = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-TIMEZONE:America/Chicago',
  'BEGIN:VEVENT', 'UID:misc-1', 'SUMMARY:Long title\\, with comma and',
  '  folded text', 'LOCATION:Room 12\\; upstairs', 'DTSTART;TZID=America/Chicago:20261223T090000',
  'DURATION:PT1H30M', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:past', 'SUMMARY:Past event', 'DTSTART;TZID=America/Chicago:20261101T090000',
  'DTEND;TZID=America/Chicago:20261101T100000', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:future', 'SUMMARY:Future event', 'DTSTART;TZID=America/Chicago:20270201T090000',
  'DTEND;TZID=America/Chicago:20270201T100000', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:overnight', 'SUMMARY:Overnight', 'DTSTART;TZID=America/Chicago:20261221T230000',
  'DTEND;TZID=America/Chicago:20261222T010000', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:earlier-today', 'SUMMARY:Earlier today', 'DTSTART;TZID=America/Chicago:20261222T020000',
  'DTEND;TZID=America/Chicago:20261222T030000', 'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n');
const misc = parseIcs(miscIcs, { now: NOW, days: 30 });
const misc1 = misc.events.find(e => e.uid === 'misc-1');
check('unfolding + escaped SUMMARY/LOCATION', misc1 && misc1.title === 'Long title, with comma and folded text' && misc1.location === 'Room 12; upstairs', JSON.stringify(misc1));
check('DURATION PT1H30M gives end 10:30 AM Chicago', misc1 && misc1.end === '2026-12-23T16:30:00.000Z', misc1 && misc1.end);
check('window: past + future excluded, overnight + earlier today included',
  !misc.events.some(e => e.uid === 'past' || e.uid === 'future') &&
  misc.events.some(e => e.uid === 'overnight') && misc.events.some(e => e.uid === 'earlier-today'),
  misc.events.map(e => e.uid).join(','));
check('DST: July is CDT (-5), January is CST (-6)',
  zonedToUtcMs(2026, 7, 1, 18, 0, 0, 'America/Chicago') === Date.UTC(2026, 6, 1, 23, 0, 0) &&
  zonedToUtcMs(2026, 1, 1, 18, 0, 0, 'America/Chicago') === Date.UTC(2026, 0, 2, 0, 0, 0));

/* ---------- 7. worker HTTP handler (mocked Google fetch) ---------- */
const SECRET_URL = 'https://calendar.google.com/calendar/ical/secret-private-id/basic.ics';
function mockResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => body };
}
function mockFetch(handler) {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, init }); return handler(url, init); };
  fn.calls = calls;
  return fn;
}
try {
  const f = mockFetch(() => mockResponse(200, weeklyIcs));
  const res = await handleRequest(new Request('https://family-calendar.test/?days=30'),
    { SECRET_ICAL_URL: SECRET_URL }, { fetch: f, now: NOW });
  const bodyText = await res.text();
  const data = JSON.parse(bodyText);
  check('worker: 200 + JSON events/count/fetchedAt/timezone', res.status === 200 && data.count === 5 && data.events.length === 5 &&
    data.windowDays === 30 && data.timezone === 'America/Chicago' && data.fetchedAt === new Date(NOW).toISOString(),
    JSON.stringify({ status: res.status, count: data.count, fetchedAt: data.fetchedAt }));
  check('worker: CORS + short cache headers', res.headers.get('Access-Control-Allow-Origin') === '*' &&
    /max-age=60/.test(res.headers.get('Cache-Control') || ''), res.headers.get('Cache-Control'));
  check('worker: secret iCal URL never appears in the response', !bodyText.includes('secret-private-id') && !bodyText.includes('google.com'), bodyText.slice(0, 120));
  check('worker: fetched SECRET_ICAL_URL from env with calendar Accept header', f.calls.length === 1 && f.calls[0].url === SECRET_URL &&
    /text\/calendar/.test(f.calls[0].init.headers.Accept));

  const fOpt = mockFetch(() => mockResponse(200, weeklyIcs));
  const resOpt = await handleRequest(new Request('https://family-calendar.test/', { method: 'OPTIONS' }),
    { SECRET_ICAL_URL: SECRET_URL }, { fetch: fOpt, now: NOW });
  check('worker: OPTIONS preflight 204, no upstream fetch', resOpt.status === 204 && resOpt.headers.get('Access-Control-Allow-Origin') === '*' && fOpt.calls.length === 0);

  const resPost = await handleRequest(new Request('https://family-calendar.test/', { method: 'POST' }), { SECRET_ICAL_URL: SECRET_URL }, { fetch: mockFetch(() => mockResponse(200, weeklyIcs)), now: NOW });
  check('worker: POST rejected 405 (read-only)', resPost.status === 405);

  const fNo = mockFetch(() => mockResponse(200, weeklyIcs));
  const resNo = await handleRequest(new Request('https://family-calendar.test/'), {}, { fetch: fNo, now: NOW });
  const noData = await resNo.json();
  check('worker: missing SECRET_ICAL_URL -> 500 setup error, no fetch', resNo.status === 500 && /SECRET_ICAL_URL/.test(noData.error) && fNo.calls.length === 0);

  const resFail = await handleRequest(new Request('https://family-calendar.test/'), { SECRET_ICAL_URL: SECRET_URL }, { fetch: mockFetch(() => mockResponse(500, 'nope')), now: NOW });
  const failData = await resFail.json();
  check('worker: upstream failure -> 502 generic error', resFail.status === 502 && /Calendar fetch failed/.test(failData.error) && !JSON.stringify(failData).includes('secret-private-id'));

  const resThrow = await handleRequest(new Request('https://family-calendar.test/'), { SECRET_ICAL_URL: SECRET_URL }, { fetch: async () => { throw new Error('network down ' + SECRET_URL); }, now: NOW });
  const throwText = await resThrow.text();
  check('worker: upstream throw -> 502 and does not leak URL', resThrow.status === 502 && !throwText.includes('secret-private-id'));

  const fClamp = mockFetch(() => mockResponse(200, weeklyIcs));
  const resClamp = await handleRequest(new Request('https://family-calendar.test/?days=999'), { SECRET_ICAL_URL: SECRET_URL }, { fetch: fClamp, now: NOW });
  const clampData = await resClamp.json();
  check('worker: days query clamped to 90', clampData.windowDays === 90, clampData.windowDays);
  const { default: worker } = await import('../calendar-worker/worker.js');
  check('worker: default export exposes fetch()', !!worker && typeof worker.fetch === 'function');

  /* ---------- 8. shared calendar client ---------- */
  const cfg = { CALENDAR_WORKER_URL: 'https://family-calendar.example.workers.dev/' };
  check('client: workerUrl trims trailing slash', CAL.workerUrl(cfg) === 'https://family-calendar.example.workers.dev');
  check('client: isConfigured false when blank', CAL.isConfigured({ CALENDAR_WORKER_URL: '  ' }) === false);
  check('client: buildUrl adds ?days / &days', CAL.buildUrl('https://x.dev', 30) === 'https://x.dev?days=30' &&
    CAL.buildUrl('https://x.dev/?a=1', 7) === 'https://x.dev/?a=1&days=7');

  const nowIso = new Date().toISOString();
  const payload = {
    events: [
      { id: 'e1', title: 'Dentist', start: '2026-12-23T15:00:00.000Z', end: '2026-12-23T16:00:00.000Z', allDay: false, when: 'Wed, Dec 23 · 9:00 AM', recurring: false },
      { title: 'No when field', start: '2026-12-25', end: '2026-12-26', allDay: true }
    ],
    fetchedAt: nowIso, windowDays: 30, timezone: 'America/Chicago'
  };
  let fetchUrl = '', fetchInit = null;
  const okFetch = async (url, init) => { fetchUrl = url; fetchInit = init; return mockResponse(200, JSON.stringify(payload)); };
  const fc = await CAL.fetchCalendar({ config: cfg, fetchImpl: okFetch });
  check('client: fetchCalendar hits worker URL with days + no-store', fetchUrl === 'https://family-calendar.example.workers.dev?days=30' && fetchInit && fetchInit.cache === 'no-store', fetchUrl);
  check('client: normalizes events + fills missing when', fc.events.length === 2 && fc.events[0].when === 'Wed, Dec 23 · 9:00 AM' &&
    fc.events[1].allDay === true && fc.events[1].when.length > 0 && fc.events[1].recurring === false && fc.timezone === 'America/Chicago');
  let missingMsg = '';
  try { await CAL.fetchCalendar({ config: {}, fetchImpl: okFetch }); } catch (e) { missingMsg = e.message; }
  check('client: missing CALENDAR_WORKER_URL rejects clearly', /not connected/i.test(missingMsg), missingMsg);
  let httpMsg = '';
  try { await CAL.fetchCalendar({ config: cfg, fetchImpl: async () => mockResponse(500, JSON.stringify({ error: 'Calendar worker is not configured yet.' })) }); } catch (e) { httpMsg = e.message; }
  check('client: worker error message is surfaced', /not configured/i.test(httpMsg), httpMsg);

  const seenStates = [];
  const cReady = CAL.createClient({ config: cfg, intervalMs: 0, fetchImpl: okFetch, onChange: st => seenStates.push(st.status) });
  cReady.start();
  const stReady = await cReady.refresh();
  cReady.stop();
  check('client: createClient start -> loading -> ready', seenStates.includes('loading') && seenStates[seenStates.length - 1] === 'ready' &&
    stReady.status === 'ready' && stReady.events.length === 2 && cReady.isStale(60000) === false, seenStates.join(','));
  const cOld = CAL.createClient({ config: cfg, intervalMs: 0, fetchImpl: async () => mockResponse(200, JSON.stringify({ ...payload, fetchedAt: new Date(NOW).toISOString() })) });
  await cOld.refresh();
  check('client: isStale true for old fetchedAt', cOld.isStale(60000) === true);

  let calls = 0;
  const flakyFetch = async () => { calls++; return calls === 1 ? mockResponse(200, JSON.stringify(payload)) : mockResponse(503, JSON.stringify({ error: 'Calendar fetch failed.' })); };
  const cFlaky = CAL.createClient({ config: cfg, intervalMs: 0, fetchImpl: flakyFetch });
  await cFlaky.refresh();
  const stErr = await cFlaky.refresh();
  check('client: refresh error keeps last events + shows error', stErr.status === 'error' && stErr.events.length === 2 && /fetch failed/i.test(stErr.error), JSON.stringify({ status: stErr.status, n: stErr.events.length, error: stErr.error }));

  check('client: initialState is disabled without URL, idle with URL', CAL.initialState({}).status === 'disabled' && CAL.initialState(cfg).status === 'idle' && CAL.initialState(cfg).events.length === 0);
  const cOff = CAL.createClient({ config: {}, intervalMs: 0, fetchImpl: okFetch });
  cOff.start();
  check('client: disabled when no worker URL', cOff.getState().status === 'disabled' && cOff.getState().events.length === 0);
  cOff.stop();

  const today = new Date(); today.setHours(12, 0, 0, 0);
  const tomorrow = new Date(today.getTime() + 86400000);
  const isoDay = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const lateToday = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 30);
  const grouped = CAL.groupByDay([
    { title: 'A', allDay: true, start: isoDay(today), when: 'Today' },
    { title: 'B', allDay: false, start: today.toISOString(), when: 'Today 12' },
    { title: 'C', allDay: false, start: lateToday.toISOString(), when: 'Today 19' },
    { title: 'D', allDay: true, start: isoDay(tomorrow), when: 'Tomorrow' }
  ]);
  check('client: groupByDay labels Today / Tomorrow (late-evening timed event stays Today)', grouped.length === 2 && grouped[0].label === 'Today' && grouped[0].events.length === 3 && grouped[1].label === 'Tomorrow', JSON.stringify(grouped.map(g => g.label + ':' + g.events.length)));
  check('client: calendarLines formats title - when', CAL.calendarLines(fc.events, 1)[0] === 'Dentist - Wed, Dec 23 · 9:00 AM');

  /* ---------- 9. hub JSON builder + CLI ---------- */
  check('hub-json: hexToRoku converts #rgb / #rrggbb', HUB.hexToRoku('#abc') === '0xAABBCCFF' && HUB.hexToRoku('#123524') === '0x123524FF' && HUB.hexToRoku('nope', '0x000000FF') === '0x000000FF');
  check('hub-json: parseHourLabel handles 12 AM / 12 PM', HUB.parseHourLabel('12:00 AM', 9) === 0 && HUB.parseHourLabel('12:30 PM', 9) === 12 && HUB.parseHourLabel('9:00 PM', 0) === 21 && HUB.parseHourLabel('7:00 AM', 0) === 7);

  const state = FH.seedState();
  state.clara.stars = 42;
  state.theme.background = { type: 'image', value: 'https://example.com/family.jpg', overlay: 0.25 };
  state.hub.slideshow.photos = ['https://example.com/a.jpg', 'data:image/png;base64,xxx', 'javascript:alert(1)'];
  state.hub.slideshow.secondsPerPhoto = 12;
  state.submissions.push({ id: 'sub-x', choreId: 'dishes', status: 'waiting' });
  state.chores[4].active = false; // Clean your room off
  const hub = HUB.buildHubJson(state, wr.events, { calendarSource: 'worker', calendarFetchedAt: '2026-12-22T12:00:00.000Z', now: NOW });
  const hubText = JSON.stringify(hub);
  check('hub-json: calendar lines come from worker events', hub.calendarSource === 'worker' && hub.calendarUpdatedAt === '2026-12-22T12:00:00.000Z' &&
    hub.calendar.length === 5 && hub.calendar[0] === 'Soccer practice - Tue, Dec 22 · 6:00 PM' && hub.calendarCount === 5, hub.calendar[0]);
  check('hub-json: theme incl. Roku hex + custom background image', hub.theme.bg === '0xE6F2E4FF' && hub.theme.accent === '0xC1121FFF' &&
    hub.theme.backgroundImage === 'https://example.com/family.jpg' && hub.theme.backgroundOverlay === 0.25, JSON.stringify(hub.theme));
  check('hub-json: chores annotate waiting + hide turned-off', hub.chores.includes('Dishes (waiting to rate)') && hub.chores.includes('Clean Litter (waiting to rate)') &&
    !hub.chores.includes('Clean your room') && hub.chores.length === 4, hub.chores.join(' | '));
  check('hub-json: stars, shopping, photos, slideshow, night dim, page widgets', hub.claraStars === 42 &&
    hub.shopping.length === 3 && hub.photos.length === 1 && hub.photos[0] === 'https://example.com/a.jpg' &&
    hub.slideshow.secondsPerPhoto === 12 && hub.nightDim.startHour === 21 && hub.nightDim.endHour === 7 &&
    hub.currentPage === 'Main hub' && hub.widgets.includes('calendar') && hub.pages.length === 3);
  check('hub-json: no dollar values or pricing helpers for TV', hubText.indexOf('$') === -1 && !/starValueDollars|STAR_VALUE_CENTS|dollar/i.test(hubText));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-hub-json-'));
  const outFile = path.join(tmpDir, 'hub.json');
  /* Use a throwaway missing config so this test stays hermetic even after
     shared/firebase-config.js is switched to live mode (worker URL set). */
  const cliEnv = Object.assign({}, process.env, { FAMILY_HUB_CONFIG_PATH: path.join(tmpDir, 'no-config.js') });
  try {
    execFileSync(process.execPath, [path.join(root, 'tools', 'build-hub-json.js'), outFile, '--demo'], { cwd: root, encoding: 'utf8', stdio: 'pipe', env: cliEnv });
    const cliHub = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    check('hub-json CLI: --demo writes valid hub.json (sample calendar fallback)', cliHub.version === 1 && cliHub.calendar.length === 3 &&
      cliHub.calendarSource === 'demo' && Array.isArray(cliHub.chores) && cliHub.claraStars === 37 && JSON.stringify(cliHub).indexOf('$') === -1,
      JSON.stringify({ source: cliHub.calendarSource, n: cliHub.calendar.length }));
    fs.rmSync(outFile, { force: true });
    let noUrlFailed = false;
    try {
      execFileSync(process.execPath, [path.join(root, 'tools', 'build-hub-json.js'), outFile], { cwd: root, encoding: 'utf8', stdio: 'pipe', env: cliEnv });
    } catch (e) { noUrlFailed = true; }
    check('hub-json CLI: refuses to write when worker URL is missing (no --demo)', noUrlFailed && !fs.existsSync(outFile));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
} catch (e) {
  fail++;
  console.log('FAIL unexpected error', e && (e.stack || e));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exit(1);

