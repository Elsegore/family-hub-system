/* Cloudflare Worker: Google Calendar secret iCal -> JSON for hub/apps, plus
   the TV hub JSON at GET /hub.json.
   The secret iCal link lives ONLY in the worker env var SECRET_ICAL_URL
   (wrangler secret put SECRET_ICAL_URL). Never put it in app code, logs,
   screenshots, or chat. Read-only: this worker never writes to Google.

   GET /?days=30 (days optional, 1-90) returns:
   { events: [{ id, uid, title, start, end, allDay, when, location, recurring }],
     count, fetchedAt, windowDays, timezone }
   Optional from=YYYY-MM-DD&to=YYYY-MM-DD (inclusive, display timezone) asks
   for an explicit range for month/week calendar grids; it is clamped in
   ics.js to 90 days before / 180 days after today and `days` is then only
   the fallback range length. RRULE events are expanded for the window
   (see ics.js).

   GET /hub.json returns the Roku TV hub document: the parent-published
   snapshot from Firestore state/tv (whitelisted, no dollar values) merged
   with live calendar lines. See hub.js. */
import { parseIcs } from './ics.js';
import {
  DEFAULT_SNAPSHOT, buildHubDocument, parseFirestoreSnapshot, firestoreDocUrl
} from './hub.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json; charset=utf-8'
};

function json(body, status, extraHeaders) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({}, CORS, extraHeaders || {})
  });
}

function resolveNow(deps) {
  if (!deps || deps.now == null) return Date.now();
  return deps.now instanceof Date ? deps.now.getTime() : Number(deps.now);
}

/* Fetch + expand the secret iCal feed. Returns { events, fetchedAt, error }. */
async function fetchCalendarEvents(env, fetchImpl, nowMs, days, range) {
  if (!env || !env.SECRET_ICAL_URL) return { events: [], fetchedAt: '', error: 'missing-secret' };
  let upstream;
  try {
    upstream = await fetchImpl(env.SECRET_ICAL_URL, {
      method: 'GET',
      headers: { Accept: 'text/calendar, text/plain;q=0.8, */*;q=0.5' },
      redirect: 'follow'
    });
  } catch (e) {
    return { events: [], fetchedAt: '', error: 'fetch-failed' };
  }
  if (!upstream || !upstream.ok) return { events: [], fetchedAt: '', error: 'bad-status' };
  let text = '';
  try { text = await upstream.text(); }
  catch (e) { return { events: [], fetchedAt: '', error: 'read-failed' }; }
  try {
    const parsed = parseIcs(text, {
      now: nowMs, days,
      from: range && range.from,
      to: range && range.to,
      displayTz: env.DISPLAY_TZ || ''
    });
    return { events: parsed.events, fetchedAt: new Date(nowMs).toISOString(), error: '', parsed };
  } catch (e) {
    return { events: [], fetchedAt: '', error: 'parse-failed' };
  }
}

/* GET / (calendar JSON for the phone apps). */
export async function handleRequest(request, env, deps) {
  deps = deps || {};
  let pathname = '/';
  try { pathname = new URL(request.url || 'https://worker.local/').pathname || '/'; } catch (e) {}
  if (/\/hub\.json$/i.test(pathname)) return handleHubRequest(request, env, deps);

  const method = (request.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (method !== 'GET' && method !== 'HEAD') {
    return json({ error: 'Method not allowed' }, 405, { 'Cache-Control': 'no-store' });
  }
  if (!env || !env.SECRET_ICAL_URL) {
    return json({ error: 'Calendar worker is not configured yet (SECRET_ICAL_URL secret missing).' }, 500,
      { 'Cache-Control': 'no-store' });
  }

  let days = 30, from = '', to = '';
  const okDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v);
  try {
    const sp = new URL(request.url || 'https://worker.local/').searchParams;
    const q = sp.get('days');
    if (q != null && q !== '') days = Math.max(1, Math.min(90, parseInt(q, 10) || 30));
    const f = String(sp.get('from') || '').trim();
    const t = String(sp.get('to') || '').trim();
    if (okDate(f)) from = f;
    if (okDate(t)) to = t;
  } catch (e) { /* keep default */ }

  const fetchImpl = deps.fetch || fetch;
  const nowMs = resolveNow(deps);
  const cal = await fetchCalendarEvents(env, fetchImpl, nowMs, days, { from, to });
  if (cal.error) {
    const msg = cal.error === 'fetch-failed' ? 'Could not reach Google Calendar.'
      : cal.error === 'bad-status' ? 'Calendar fetch failed.'
      : 'Could not read the calendar feed.';
    return json({ error: msg }, 502, { 'Cache-Control': 'no-store' });
  }

  return json({
    events: cal.events,
    count: cal.events.length,
    fetchedAt: cal.fetchedAt,
    windowDays: cal.parsed.windowDays,
    timezone: cal.parsed.timezone
  }, 200, { 'Cache-Control': 'public, max-age=60' });
}

/* GET /hub.json (TV hub document: snapshot + live calendar). */
export async function handleHubRequest(request, env, deps) {
  deps = deps || {};
  env = env || {};
  const method = (request.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (method !== 'GET' && method !== 'HEAD') {
    return json({ error: 'Method not allowed' }, 405, { 'Cache-Control': 'no-store' });
  }

  const fetchImpl = deps.fetch || fetch;
  const nowMs = resolveNow(deps);
  const nowIso = new Date(nowMs).toISOString();

  /* 1. TV snapshot published by the parent app (Firestore state/tv, public read). */
  let snapshot = DEFAULT_SNAPSHOT;
  let source = 'default';
  let snapshotUpdatedAt = '';
  if (env.FIREBASE_PROJECT_ID && env.FIREBASE_API_KEY && env.FAMILY_ID) {
    let res, body = '';
    try {
      res = await fetchImpl(firestoreDocUrl(env), { method: 'GET', headers: { Accept: 'application/json' } });
      if (res.status === 403) {
        return json({ error: 'TV snapshot is not readable. Publish firestore.rules so state/tv has public read.' }, 502,
          { 'Cache-Control': 'no-store' });
      }
      if (res.status !== 404) {
        if (!res.ok) return json({ error: 'Could not read the TV snapshot.' }, 502, { 'Cache-Control': 'no-store' });
        body = await res.text();
        const parsed = parseFirestoreSnapshot(body);
        if (!parsed) return json({ error: 'Could not read the TV snapshot.' }, 502, { 'Cache-Control': 'no-store' });
        snapshot = parsed.snapshot;
        snapshotUpdatedAt = parsed.updatedAt;
        source = 'firestore';
      }
    } catch (e) {
      return json({ error: 'Could not read the TV snapshot.' }, 502, { 'Cache-Control': 'no-store' });
    }
  }

  /* 2. Live calendar lines (best effort: the hub still renders without them). */
  let events = [], calendarSource = 'unavailable', calendarUpdatedAt = '';
  if (env.SECRET_ICAL_URL) {
    const cal = await fetchCalendarEvents(env, fetchImpl, nowMs, 30);
    if (!cal.error) {
      events = cal.events;
      calendarSource = 'worker';
      calendarUpdatedAt = cal.fetchedAt;
    }
  }

  const doc = buildHubDocument(snapshot, events, {
    nowIso, source, snapshotUpdatedAt, calendarSource, calendarUpdatedAt
  });
  return json(doc, 200, { 'Cache-Control': 'public, max-age=30' });
}

export default {
  async fetch(request, env) {
    return handleRequest(request, env);
  }
};
