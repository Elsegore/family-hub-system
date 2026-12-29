/* notifications-worker — Family Hub push notifications (FCM HTTP v1).
   Free Cloudflare Worker + Firebase Cloud Messaging (Spark plan, no Blaze).

   POST /notify  (Authorization: Bearer <Firebase ID token>)
     Body: { familyId, event, data }
     Verifies the caller's Firebase ID token + member role in Firestore REST,
     then sends (or queues) push notifications according to
     families/{id}/state/notifications:
       events: instant | digest | off   (per event)
       quietHours: { enabled, start, end }  -> deferred until quiet hours end
       digestTime: "HH:MM"                  -> daily digest flush
       reminders.minutesBefore              -> chore due reminders to Clara
     Events:
       kid:    choreSubmitted, rewardRequested
       parent: choreApproved, choreSentBack, rewardApproved, test

   scheduled() (cron every 5 min via wrangler [triggers])
     Flushes quiet-hours + digest queues, sends due chore reminders, and
     mirrors live phone locations (families/{id}/locations) into the public
     state/tv snapshot so the Roku map stays fresh while phone apps are closed.

   Env vars:    FIREBASE_PROJECT_ID, FIREBASE_API_KEY, FAMILY_ID, DEFAULT_TZ
   Env secret:  FIREBASE_SERVICE_ACCOUNT  (service account JSON key, never commit)

   Never stores or sends dollar values — stars only. */
'use strict';

const DEFAULT_TZ = 'America/Chicago';
const FS_ROOT = 'https://firestore.googleapis.com/v1/projects';
const FCM_ROOT = 'https://fcm.googleapis.com/v1/projects';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const IDENTITY_ROOT = 'https://identitytoolkit.googleapis.com/v1';

const EVENT_ROLES = {
  choreSubmitted: ['kid'],
  rewardRequested: ['kid'],
  choreApproved: ['parent'],
  choreSentBack: ['parent'],
  rewardApproved: ['parent'],
  test: ['parent', 'kid']
};
const EVENT_DEFAULT = {
  choreSubmitted: 'instant',
  rewardRequested: 'instant',
  choreApproved: 'instant',
  choreSentBack: 'instant',
  rewardApproved: 'instant',
  choreReminder: 'instant'
};
const NOTIFY_EVENTS = Object.keys(EVENT_DEFAULT);

function corsHeaders(extra) {
  return Object.assign({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400'
  }, extra || {});
}
function jsonResponse(data, status, extra) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: corsHeaders(Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, extra || {}))
  });
}

/* ---------------- small helpers ---------------- */
function str(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max || 140);
}
function num(v, fallback) {
  const n = Number(v);
  return isFinite(n) ? n : fallback;
}
function validClock(v, fallback) {
  return (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)) ? v : fallback;
}
function minutesOf(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

/* Parse "8:45 PM" or "20:45" -> minutes since midnight (null if invalid). */
function parseDueMinutes(label) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*(AM|PM)?\s*$/i.exec(String(label || ''));
  if (!m) return null;
  let h = Number(m[1]), min = Number(m[2]);
  const ap = m[3] ? m[3].toUpperCase() : null;
  if (min > 59) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    if (ap === 'AM') h = h === 12 ? 0 : h;
    else h = h === 12 ? 12 : h + 12;
  } else if (h > 23) return null;
  return h * 60 + min;
}

function zonedParts(date, tz) {
  const zone = tz || DEFAULT_TZ;
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hour12: false, year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short'
    });
  } catch (e) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: DEFAULT_TZ, hour12: false, year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short'
    });
  }
  const p = {};
  fmt.formatToParts(date).forEach(function (x) { if (x.type !== 'literal') p[x.type] = x.value; });
  let hour = Number(p.hour);
  if (hour === 24) hour = 0;
  const DAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    date: p.year + '-' + p.month + '-' + p.day,
    hour: hour,
    minute: Number(p.minute),
    minutes: hour * 60 + Number(p.minute),
    weekday: DAYS[p.weekday] != null ? DAYS[p.weekday] : new Date(date).getUTCDay()
  };
}

function inQuiet(minutes, quiet) {
  if (!quiet || quiet.enabled === false) return false;
  const s = minutesOf(quiet.start), e = minutesOf(quiet.end);
  if (s === e) return false;
  if (s < e) return minutes >= s && minutes < e;
  return minutes >= s || minutes < e;
}

function normalizeSettings(raw) {
  const out = {
    enabled: true,
    events: Object.assign({}, EVENT_DEFAULT),
    quietHours: { enabled: true, start: '20:30', end: '07:00' },
    digestTime: '18:00',
    reminders: { minutesBefore: 30 },
    timezone: ''
  };
  if (!raw || typeof raw !== 'object') return out;
  out.enabled = raw.enabled !== false;
  if (raw.events && typeof raw.events === 'object') {
    NOTIFY_EVENTS.forEach(function (k) {
      const m = raw.events[k];
      if (m === 'instant' || m === 'digest' || m === 'off') out.events[k] = m;
    });
  }
  if (raw.quietHours && typeof raw.quietHours === 'object') {
    out.quietHours.enabled = raw.quietHours.enabled !== false;
    out.quietHours.start = validClock(raw.quietHours.start, out.quietHours.start);
    out.quietHours.end = validClock(raw.quietHours.end, out.quietHours.end);
  }
  out.digestTime = validClock(raw.digestTime, out.digestTime);
  if (raw.reminders && typeof raw.reminders === 'object') {
    const mb = Number(raw.reminders.minutesBefore);
    if (isFinite(mb) && mb >= 0 && mb <= 180) out.reminders.minutesBefore = Math.round(mb);
  }
  if (typeof raw.timezone === 'string' && raw.timezone.length <= 64 && /^[A-Za-z0-9_+\-\/]+$/.test(raw.timezone)) {
    out.timezone = raw.timezone;
  }
  return out;
}

/* ---------------- message templates ---------------- */
function messageFor(event, data, callerRole) {
  const d = data || {};
  const title = str(d.title || d.name, 80) || 'Chore';
  const stars = Math.max(0, Math.round(num(d.stars, 0)));
  const item = !!d.item;
  switch (event) {
    case 'choreSubmitted': {
      const max = Math.max(0, Math.round(num(d.maxStars, 0)));
      return {
        audience: 'parents', tab: 'home', event: event, title: 'Chore waiting ⭐',
        body: title + ' is waiting for a parent to rate' + (max > 0 ? ' (up to ⭐ ' + max + ')' : '')
      };
    }
    case 'rewardRequested':
      return {
        audience: 'parents', tab: 'home', event: event, title: 'Reward request 🎁',
        body: item
          ? 'Clara asked to unlock ' + title + ' (⭐ ' + stars + ')'
          : 'Clara asked for ' + title + ' (⭐ ' + stars + ')'
      };
    case 'choreApproved':
      return {
        audience: 'kid', tab: 'stars', event: event, title: 'Stars earned ⭐',
        body: '+' + stars + ' stars for ' + title + '!'
      };
    case 'choreSentBack':
      return {
        audience: 'kid', tab: 'chores', event: event, title: 'Chore sent back',
        body: title + ': ' + (str(d.message, 120) || 'Try again, please.')
      };
    case 'rewardApproved':
      return {
        audience: 'kid', tab: item ? 'monster' : 'rewards', event: event,
        title: 'Reward approved 🎉',
        body: item
          ? 'New monster item unlocked: ' + title + '!'
          : title + ' approved — ⭐ ' + stars + ' stars used'
      };
    case 'choreReminder':
      return {
        audience: 'kid', tab: 'chores', event: event, title: 'Chore reminder ⏰',
        body: title + ' is due at ' + (str(d.dueTime, 24) || 'today')
      };
    case 'test':
    default:
      return {
        audience: callerRole === 'kid' ? 'kid' : 'parents', tab: 'home', event: 'test',
        title: 'Family Hub test 🔔', body: 'Push notifications are working!'
      };
  }
}

/* ---------------- base64 / JWT / Google OAuth ---------------- */
function b64urlFromBytes(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlFromString(s) {
  return b64urlFromBytes(new TextEncoder().encode(s));
}
function pemToBytes(pem) {
  const body = String(pem || '').replace(/-----BEGIN [^-]+-----/g, '').replace(/-----END [^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

let tokenCache = null;
function resetTokenCache() { tokenCache = null; }

async function getAccessToken(env, fetchImpl) {
  const raw = env && env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error('NOT_CONFIGURED');
  let sa;
  try { sa = JSON.parse(raw); } catch (e) { throw new Error('BAD_SERVICE_ACCOUNT'); }
  if (!sa.client_email || !sa.private_key) throw new Error('BAD_SERVICE_ACCOUNT');
  const now = Math.floor(Date.now() / 1000);
  if (tokenCache && tokenCache.email === sa.client_email && tokenCache.exp > now + 60) return tokenCache.token;
  const tokenUri = sa.token_uri || OAUTH_TOKEN_URL;
  const header = b64urlFromString(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64urlFromString(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore',
    aud: tokenUri,
    iat: now,
    exp: now + 3600
  }));
  const unsigned = header + '.' + claim;
  const key = await crypto.subtle.importKey(
    'pkcs8', pemToBytes(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const assertion = unsigned + '.' + b64urlFromBytes(new Uint8Array(sig));
  const res = await fetchImpl(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=' + encodeURIComponent(assertion)
  });
  if (!res.ok) throw new Error('OAUTH_FAILED_' + res.status);
  const data = await res.json();
  if (!data.access_token) throw new Error('OAUTH_NO_TOKEN');
  tokenCache = { email: sa.client_email, token: data.access_token, exp: now + Math.min(3500, Math.max(60, num(data.expires_in, 3600))) };
  return tokenCache.token;
}

/* ---------------- Firestore REST (admin via service account) ---------------- */
function fsDocUrl(env, path) {
  return FS_ROOT + '/' + encodeURIComponent(env.FIREBASE_PROJECT_ID) + '/databases/(default)/documents/' + path.split('/').map(encodeURIComponent).join('/');
}
function toFsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsValue) } };
  if (typeof v === 'object') {
    const fields = {};
    Object.keys(v).forEach(function (k) { if (v[k] !== undefined) fields[k] = toFsValue(v[k]); });
    return { mapValue: { fields: fields } };
  }
  return { nullValue: null };
}
function fromFsValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return !!v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return ((v.arrayValue && v.arrayValue.values) || []).map(fromFsValue);
  if ('mapValue' in v) {
    const out = {};
    const f = (v.mapValue && v.mapValue.fields) || {};
    Object.keys(f).forEach(function (k) { out[k] = fromFsValue(f[k]); });
    return out;
  }
  return null;
}
function toFsFields(obj) {
  const fields = {};
  Object.keys(obj || {}).forEach(function (k) { if (obj[k] !== undefined) fields[k] = toFsValue(obj[k]); });
  return fields;
}
function fromFsDoc(doc) {
  const out = {};
  const f = (doc && doc.fields) || {};
  Object.keys(f).forEach(function (k) { out[k] = fromFsValue(f[k]); });
  return out;
}
async function fsGet(env, token, path, fetchImpl) {
  const res = await fetchImpl(fsDocUrl(env, path), { headers: { Authorization: 'Bearer ' + token } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('FIRESTORE_GET_' + res.status);
  return fromFsDoc(await res.json());
}
async function fsSet(env, token, path, obj, fetchImpl) {
  const res = await fetchImpl(fsDocUrl(env, path), {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: toFsFields(obj) })
  });
  if (!res.ok) throw new Error('FIRESTORE_SET_' + res.status);
  return true;
}
async function fsDelete(env, token, path, fetchImpl) {
  const res = await fetchImpl(fsDocUrl(env, path), { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } });
  return res.ok || res.status === 404;
}
async function fsList(env, token, collectionPath, fetchImpl) {
  const res = await fetchImpl(fsDocUrl(env, collectionPath), { headers: { Authorization: 'Bearer ' + token } });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error('FIRESTORE_LIST_' + res.status);
  const data = await res.json();
  return (data.documents || []).map(function (d) {
    const id = String(d.name || '').split('/').pop();
    return Object.assign({ id: id }, fromFsDoc(d));
  });
}

/* ---------------- device delivery ---------------- */
function rolesForAudience(audience) {
  if (audience === 'parents') return ['parent'];
  if (audience === 'kid') return ['kid'];
  return [];
}
async function sendFcm(env, accessToken, deviceToken, item, fetchImpl) {
  const body = {
    message: {
      token: deviceToken,
      notification: { title: item.title, body: item.body },
      data: {
        tab: String(item.tab || 'home'),
        event: String(item.event || '')
      },
      android: {
        priority: 'HIGH',
        notification: { channel_id: 'family_hub', sound: 'default' }
      }
    }
  };
  const res = await fetchImpl(FCM_ROOT + '/' + encodeURIComponent(env.FIREBASE_PROJECT_ID) + '/messages:send', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (res.ok) return { ok: true, prune: false };
  let text = '';
  try { text = await res.text(); } catch (e) {}
  const prune = res.status === 404 || /UNREGISTERED|NOT_FOUND|Requested entity was not found/i.test(text);
  return { ok: false, prune: prune, status: res.status };
}
/* One push item -> all devices for that audience. Prunes dead tokens. */
async function deliver(env, accessToken, item, fetchImpl) {
  const fam = env.FAMILY_ID;
  const roles = rolesForAudience(item.audience);
  if (!roles.length) return { sent: 0, failed: 0, pruned: 0 };
  let devices;
  try { devices = await fsList(env, accessToken, 'families/' + fam + '/devices', fetchImpl); }
  catch (e) { return { sent: 0, failed: 0, pruned: 0, error: e.message }; }
  let sent = 0, failed = 0, pruned = 0;
  for (const dev of devices) {
    if (roles.indexOf(dev.role) < 0) continue;
    if (!dev.id) continue;
    let r;
    try { r = await sendFcm(env, accessToken, dev.id, item, fetchImpl); }
    catch (e) { r = { ok: false, prune: false }; }
    if (r.ok) sent++;
    else {
      failed++;
      if (r.prune) {
        try { await fsDelete(env, accessToken, 'families/' + fam + '/devices/' + dev.id, fetchImpl); pruned++; } catch (e) {}
      }
    }
  }
  return { sent: sent, failed: failed, pruned: pruned };
}

/* ---------------- queue/meta state ---------------- */
function metaPath(env) { return 'families/' + env.FAMILY_ID + '/notifyState/meta'; }
function parseJsonArray(s) {
  if (Array.isArray(s)) return s;
  try { const v = JSON.parse(s || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
async function loadMeta(env, token, fetchImpl) {
  const d = await fsGet(env, token, metaPath(env), fetchImpl);
  return {
    items: parseJsonArray(d && d.itemsJson),
    lastDigestDate: (d && d.lastDigestDate) || '',
    reminders: parseJsonArray(d && d.remindersJson).map(String)
  };
}
async function saveMeta(env, token, meta, fetchImpl) {
  return fsSet(env, token, metaPath(env), {
    itemsJson: JSON.stringify(meta.items || []),
    lastDigestDate: meta.lastDigestDate || '',
    remindersJson: JSON.stringify(meta.reminders || [])
  }, fetchImpl);
}

/* ---------------- POST /notify ---------------- */
async function verifyFirebaseUser(env, idToken, fetchImpl) {
  if (!env.FIREBASE_API_KEY) throw new Error('NOT_CONFIGURED');
  const res = await fetchImpl(IDENTITY_ROOT + '/accounts:lookup?key=' + encodeURIComponent(env.FIREBASE_API_KEY), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: idToken })
  });
  if (!res.ok) return null;
  const data = await res.json().catch(function () { return null; });
  const user = data && data.users && data.users[0];
  return user && user.localId ? user.localId : null;
}

async function handleNotify(request, env, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);

  if (!env || !env.FIREBASE_SERVICE_ACCOUNT || !env.FIREBASE_PROJECT_ID || !env.FIREBASE_API_KEY || !env.FAMILY_ID) {
    return jsonResponse({ ok: false, error: 'Notifications worker is not configured yet (missing env vars or FIREBASE_SERVICE_ACCOUNT secret).' }, 500);
  }
  let body;
  try { body = await request.json(); } catch (e) { return jsonResponse({ ok: false, error: 'Bad JSON body' }, 400); }
  if (!body || typeof body !== 'object') return jsonResponse({ ok: false, error: 'Bad request' }, 400);
  if (body.familyId && body.familyId !== env.FAMILY_ID) return jsonResponse({ ok: false, error: 'Forbidden' }, 403);
  const event = String(body.event || '');
  if (!EVENT_ROLES[event]) return jsonResponse({ ok: false, error: 'Unknown event' }, 400);

  const auth = request.headers.get('Authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  if (!m) return jsonResponse({ ok: false, error: 'Sign in required' }, 401);

  let accessToken, uid;
  try {
    uid = await verifyFirebaseUser(env, m[1], doFetch);
    if (!uid) return jsonResponse({ ok: false, error: 'Invalid sign-in token' }, 401);
    accessToken = await getAccessToken(env, doFetch);
  } catch (e) {
    if (e && e.message === 'BAD_SERVICE_ACCOUNT') return jsonResponse({ ok: false, error: 'FIREBASE_SERVICE_ACCOUNT secret is not a valid service account JSON.' }, 500);
    return jsonResponse({ ok: false, error: 'Auth check failed' }, 500);
  }

  let member;
  try { member = await fsGet(env, accessToken, 'families/' + env.FAMILY_ID + '/members/' + uid, doFetch); }
  catch (e) { return jsonResponse({ ok: false, error: 'Could not read member profile' }, 500); }
  const role = member && member.role;
  if (!role || (EVENT_ROLES[event] || []).indexOf(role) < 0) {
    return jsonResponse({ ok: false, error: 'Not allowed for this account' }, 403);
  }

  const data = body.data && typeof body.data === 'object' ? body.data : {};
  const item = messageFor(event, data, role);

  // Test button: send right away to the caller's own devices (ignores digest/quiet).
  if (event === 'test') {
    item.audience = role === 'parent' ? 'parents' : 'kid';
    const res = await deliver(env, accessToken, item, doFetch);
    return jsonResponse({ ok: true, sent: res.sent, failed: res.failed, pruned: res.pruned });
  }

  let settings = normalizeSettings(null);
  try {
    const raw = await fsGet(env, accessToken, 'families/' + env.FAMILY_ID + '/state/notifications', doFetch);
    settings = normalizeSettings(raw);
  } catch (e) {}
  if (!settings.enabled) return jsonResponse({ ok: true, skipped: 'disabled' });
  const mode = settings.events[event] || 'instant';
  if (mode === 'off') return jsonResponse({ ok: true, skipped: 'off' });

  const tz = settings.timezone || env.DEFAULT_TZ || DEFAULT_TZ;
  const parts = zonedParts(new Date(), tz);
  const quiet = inQuiet(parts.minutes, settings.quietHours);

  if (mode === 'digest' || quiet) {
    try {
      const meta = await loadMeta(env, accessToken, doFetch);
      meta.items.push(Object.assign({}, item, {
        mode: mode === 'digest' ? 'digest' : 'quiet',
        at: Date.now()
      }));
      if (meta.items.length > 200) meta.items = meta.items.slice(-200);
      await saveMeta(env, accessToken, meta, doFetch);
      return jsonResponse({ ok: true, queued: mode === 'digest' ? 'digest' : 'quiet' });
    } catch (e) {
      return jsonResponse({ ok: false, error: 'Could not queue notification' }, 500);
    }
  }

  const res = await deliver(env, accessToken, item, doFetch);
  return jsonResponse({ ok: true, sent: res.sent, failed: res.failed, pruned: res.pruned });
}

/* ---------------- scheduled(): digests, quiet flush, chore reminders, live locations ---------------- */
function sameLocalDate(ms, tz, date) {
  if (!ms) return false;
  try { return zonedParts(new Date(Number(ms)), tz).date === date; } catch (e) { return false; }
}

/* TV-safe live locations: mirrors shared/hub-json.js (no uid/role/secrets). */
function locationSnapshot(locations, nowMs) {
  const now = nowMs == null ? Date.now() : Number(nowMs);
  const out = { locations: [], locationMarkers: [], locationMapUrl: '' };
  try {
    const locs = Array.isArray(locations) ? locations : [];
    locs.forEach(function (loc) {
      if (!loc || typeof loc !== 'object') return;
      if (loc.sharing === false) return;
      const lat = Number(loc.lat), lon = Number(loc.lon);
      if (!isFinite(lat) || !isFinite(lon)) return;
      if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return;
      const name = str(loc.name, 40) || 'Family';
      const updatedAt = Number(loc.updatedAt || 0);
      const ageMin = updatedAt ? Math.max(0, Math.round((now - updatedAt) / 60000)) : null;
      const ageLabel = ageMin == null ? '' : (ageMin < 1 ? 'just now' : (ageMin < 60 ? ageMin + ' min ago' : (Math.round(ageMin / 60) + ' hr ago')));
      out.locations.push(name + (ageLabel ? ' — ' + ageLabel : '') + ' (' + lat.toFixed(4) + ', ' + lon.toFixed(4) + ')');
      out.locationMarkers.push({ name: name, lat: lat, lon: lon, updatedAt: updatedAt || 0, ageLabel: ageLabel });
    });
    if (out.locationMarkers.length) {
      const centerLat = out.locationMarkers.reduce(function (a, m) { return a + m.lat; }, 0) / out.locationMarkers.length;
      const centerLon = out.locationMarkers.reduce(function (a, m) { return a + m.lon; }, 0) / out.locationMarkers.length;
      const colors = ['ol-marker-blue', 'ol-marker-red', 'ol-marker-green', 'ol-marker-gold'];
      const markers = out.locationMarkers.map(function (m, i) {
        return m.lat.toFixed(5) + ',' + m.lon.toFixed(5) + ',' + colors[i % colors.length];
      }).join('|');
      out.locationMapUrl = 'https://staticmap.openstreetmap.de/staticmap.php?center=' + centerLat.toFixed(5) + ',' + centerLon.toFixed(5) +
        '&zoom=12&size=640x360&maptype=mapnik&markers=' + encodeURIComponent(markers);
    }
  } catch (e) {
    out.locations = [];
    out.locationMarkers = [];
    out.locationMapUrl = '';
  }
  out.locationMarkers = out.locationMarkers.slice(0, 10);
  return out;
}

async function syncLiveLocations(env, accessToken, fetchImpl, nowMs, preloadedLocations) {
  let locs = preloadedLocations;
  if (!Array.isArray(locs)) {
    try { locs = await fsList(env, accessToken, 'families/' + env.FAMILY_ID + '/locations', fetchImpl); }
    catch (e) { return { ok: false, error: 'locations', count: 0 }; }
  }
  const live = locationSnapshot(locs, nowMs);
  const tvPath = 'families/' + env.FAMILY_ID + '/state/tv';
  let tvDoc;
  try { tvDoc = await fsGet(env, accessToken, tvPath, fetchImpl); }
  catch (e) { return { ok: false, error: 'tv-read', count: live.locationMarkers.length }; }
  if (!tvDoc || typeof tvDoc.json !== 'string' || !tvDoc.json) {
    return { ok: true, skipped: 'no-tv', count: live.locationMarkers.length };
  }
  let snap;
  try { snap = JSON.parse(tvDoc.json); } catch (e) { return { ok: false, error: 'tv-json', count: live.locationMarkers.length }; }
  if (!snap || typeof snap !== 'object') return { ok: false, error: 'tv-json', count: live.locationMarkers.length };
  const before = JSON.stringify([snap.locations, snap.locationMarkers, snap.locationMapUrl]);
  snap.locations = live.locations;
  snap.locationMarkers = live.locationMarkers;
  snap.locationMapUrl = live.locationMapUrl;
  const after = JSON.stringify([snap.locations, snap.locationMarkers, snap.locationMapUrl]);
  if (before === after) return { ok: true, updated: false, count: live.locationMarkers.length };
  const out = Object.assign({}, tvDoc, {
    json: JSON.stringify(snap),
    updatedAt: nowMs == null ? Date.now() : Number(nowMs),
    version: tvDoc.version || 1
  });
  delete out.id;
  try { await fsSet(env, accessToken, tvPath, out, fetchImpl); }
  catch (e) { return { ok: false, error: 'tv-write', count: live.locationMarkers.length }; }
  return { ok: true, updated: true, count: live.locationMarkers.length };
}

async function handleCron(env, fetchImpl, nowMs) {
  const doFetch = fetchImpl || fetch;
  if (!env || !env.FIREBASE_SERVICE_ACCOUNT || !env.FIREBASE_PROJECT_ID || !env.FAMILY_ID) {
    return { ok: false, skipped: 'not-configured' };
  }
  let accessToken;
  try { accessToken = await getAccessToken(env, doFetch); }
  catch (e) { return { ok: false, error: 'auth' }; }

  const now = new Date(nowMs == null ? Date.now() : nowMs);
  let settings;
  try {
    const raw = await fsGet(env, accessToken, 'families/' + env.FAMILY_ID + '/state/notifications', doFetch);
    settings = normalizeSettings(raw);
  } catch (e) { return { ok: false, error: 'settings' }; }
  const tz = settings.timezone || env.DEFAULT_TZ || DEFAULT_TZ;
  const parts = zonedParts(now, tz);
  const quiet = inQuiet(parts.minutes, settings.quietHours);

  let meta;
  try { meta = await loadMeta(env, accessToken, doFetch); }
  catch (e) { return { ok: false, error: 'meta' }; }

  const summary = { ok: true, sent: 0, flushedQuiet: 0, flushedDigest: 0, reminders: 0 };
  let metaChanged = false;

  if (settings.enabled && meta.items.length) {
    // 1) Quiet-hours queue: deliver as soon as quiet hours are over.
    if (!quiet) {
      const keep = [];
      for (const it of meta.items) {
        if (it.mode === 'quiet') {
          const r = await deliver(env, accessToken, it, doFetch);
          summary.sent += r.sent;
          summary.flushedQuiet++;
          metaChanged = true;
        } else keep.push(it);
      }
      meta.items = keep;
    }
    // 2) Daily digest: flush once per local day at/after digestTime when not quiet.
    if (!quiet && parts.minutes >= minutesOf(settings.digestTime) && meta.lastDigestDate !== parts.date) {
      const digestItems = meta.items.filter(function (it) { return it.mode === 'digest'; });
      if (digestItems.length) {
        // Collapse same-event duplicates into one line per item kind for Clara/parents.
        for (const it of digestItems) {
          const r = await deliver(env, accessToken, it, doFetch);
          summary.sent += r.sent;
          summary.flushedDigest++;
        }
        meta.items = meta.items.filter(function (it) { return it.mode !== 'digest'; });
        meta.lastDigestDate = parts.date;
        metaChanged = true;
      }
    }
  }

  // 3) Scheduled chore due reminders -> Clara.
  if (settings.enabled && settings.events.choreReminder !== 'off') {
    const mode = settings.events.choreReminder || 'instant';
    const before = settings.reminders.minutesBefore;
    try {
      const chores = await fsList(env, accessToken, 'families/' + env.FAMILY_ID + '/chores', doFetch);
      const submissions = await fsList(env, accessToken, 'families/' + env.FAMILY_ID + '/submissions', doFetch);
      const sentToday = meta.reminders.filter(function (k) { return k.slice(-10) === parts.date; });
      const reminders = sentToday.slice();
      for (const chore of chores) {
        if (!chore || chore.active === false) continue;
        const assignee = chore.assignee || 'clara';
        if (assignee !== 'clara') continue;
        const days = Array.isArray(chore.days) ? chore.days.map(Number) : [0, 1, 2, 3, 4, 5, 6];
        if (days.indexOf(parts.weekday) < 0) continue;
        const due = parseDueMinutes(chore.dueTime);
        if (due == null) continue;
        if (parts.minutes < due - before || parts.minutes > due) continue;
        const key = String(chore.id) + ':' + parts.date;
        if (reminders.indexOf(key) >= 0) continue;
        const done = submissions.some(function (s) {
          return s && s.choreId === chore.id &&
            (s.status === 'waiting' || s.status === 'approved') &&
            sameLocalDate(s.createdAt || s.submittedAt, tz, parts.date);
        });
        if (done) continue;
        const item = messageFor('choreReminder', { title: chore.title, dueTime: chore.dueTime }, 'kid');
        if (mode === 'digest' || quiet) {
          meta.items.push(Object.assign({}, item, { mode: mode === 'digest' ? 'digest' : 'quiet', at: Date.now() }));
        } else {
          const r = await deliver(env, accessToken, item, doFetch);
          summary.sent += r.sent;
        }
        reminders.push(key);
        summary.reminders++;
        metaChanged = true;
      }
      meta.reminders = reminders;
    } catch (e) {}
  }

  if (metaChanged) {
    if (meta.items.length > 200) meta.items = meta.items.slice(-200);
    try { await saveMeta(env, accessToken, meta, doFetch); } catch (e) {}
  }

  // 4) Live phone locations -> public state/tv snapshot for the Roku map.
  let locSync;
  try { locSync = await syncLiveLocations(env, accessToken, doFetch, now.getTime()); }
  catch (e) { locSync = { ok: false, error: 'locations' }; }
  summary.locations = locSync.count || 0;
  summary.tvUpdated = !!locSync.updated;
  if (locSync.skipped) summary.tvSkipped = locSync.skipped;
  if (locSync.error) summary.tvError = locSync.error;
  return summary;
}

/* ---------------- routing ---------------- */
async function route(request, env, fetchImpl) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (path === '/notify') return handleNotify(request, env, fetchImpl);
  if (path === '/health') {
    const configured = !!(env && env.FIREBASE_SERVICE_ACCOUNT && env.FIREBASE_PROJECT_ID && env.FIREBASE_API_KEY && env.FAMILY_ID);
    return jsonResponse({ ok: true, service: 'family-hub-notify', configured: configured });
  }
  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

export default {
  async fetch(request, env, ctx) { return route(request, env); },
  async scheduled(event, env, ctx) {
    const run = handleCron(env).then(function (r) { console.log('[notify-cron]', JSON.stringify(r)); return r; });
    if (ctx && ctx.waitUntil) ctx.waitUntil(run);
    return run;
  }
};

export {
  route, handleNotify, handleCron, messageFor, normalizeSettings, zonedParts,
  inQuiet, parseDueMinutes, minutesOf, deliver, getAccessToken, resetTokenCache,
  toFsValue, fromFsValue, toFsFields, fromFsDoc, verifyFirebaseUser,
  locationSnapshot, syncLiveLocations
};
