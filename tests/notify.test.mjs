/* Run: node tests/notify.test.mjs
   Tests the notifications Cloudflare Worker offline: message templates,
   settings normalization, quiet hours/timezone math, Firebase ID token +
   member role checks, FCM HTTP v1 delivery (with a real RSA service-account
   key signed in Web Crypto), digest/quiet queueing, chore reminders and dead
   token pruning. No network: fetch is mocked. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  route, handleNotify, handleCron, messageFor, normalizeSettings, zonedParts,
  inQuiet, parseDueMinutes, minutesOf, resetTokenCache, toFsFields, fromFsDoc,
  locationSnapshot
} from '../notifications-worker/worker.js';

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name); }
}
function clock(mins) {
  const m = ((mins % 1440) + 1440) % 1440;
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}

// ---- template / pure helpers ----
check('message: choreSubmitted for parents, stars only', (() => {
  const m = messageFor('choreSubmitted', { title: 'Dishes', maxStars: 5 }, 'kid');
  return m.audience === 'parents' && m.tab === 'home' && /Dishes/.test(m.body) && /5/.test(m.body) && !/\$/.test(m.body);
})());
check('message: rewardRequested item tab home', (() => {
  const m = messageFor('rewardRequested', { title: 'Party Hat', stars: 8, item: true }, 'kid');
  return m.audience === 'parents' && /Party Hat/.test(m.body) && /8/.test(m.body) && !/dollar|\$/i.test(m.body);
})());
check('message: choreApproved to Clara stars', (() => {
  const m = messageFor('choreApproved', { title: 'Laundry', stars: 4 }, 'parent');
  return m.audience === 'kid' && m.tab === 'stars' && /\+4/.test(m.body);
})());
check('message: choreSentBack includes parent message', (() => {
  const m = messageFor('choreSentBack', { title: 'Trash', message: 'Take it to the curb' }, 'parent');
  return m.audience === 'kid' && m.tab === 'chores' && /curb/.test(m.body);
})());
check('message: rewardApproved monster item routes to monster tab', (() => {
  const m = messageFor('rewardApproved', { title: 'Puppy', stars: 20, item: true }, 'parent');
  return m.audience === 'kid' && m.tab === 'monster' && /Puppy/.test(m.body);
})());
check('message: rewardApproved regular reward routes to rewards tab', (() => {
  const m = messageFor('rewardApproved', { title: 'Movie night', stars: 25, item: false }, 'parent');
  return m.audience === 'kid' && m.tab === 'rewards' && /Movie night/.test(m.body);
})());
check('message: choreReminder has due time', (() => {
  const m = messageFor('choreReminder', { title: 'Feed dog', dueTime: '7:30 AM' }, 'kid');
  return m.audience === 'kid' && m.tab === 'chores' && /7:30 AM/.test(m.body);
})());
check('message: test to caller role', (() => {
  return messageFor('test', {}, 'parent').audience === 'parents' &&
    messageFor('test', {}, 'kid').audience === 'kid';
})());
check('normalizeSettings: defaults + invalid values cleaned', (() => {
  const d = normalizeSettings(null);
  const n = normalizeSettings({
    enabled: false,
    events: { choreSubmitted: 'digest', bogus: 'instant', choreApproved: 'nope' },
    quietHours: { enabled: false, start: '25:00', end: '06:30' },
    digestTime: '99:99', reminders: { minutesBefore: 999 }, timezone: 'bad tz!'
  });
  return d.enabled === true && d.events.choreSubmitted === 'instant' &&
    n.enabled === false && n.events.choreSubmitted === 'digest' && n.events.choreApproved === 'instant' &&
    !('bogus' in n.events) && n.quietHours.enabled === false && n.quietHours.start === '20:30' &&
    n.quietHours.end === '06:30' && n.digestTime === '18:00' &&
    n.reminders.minutesBefore === 30 && n.timezone === '';
})());
check('inQuiet: overnight + daytime windows', (() => {
  const night = { enabled: true, start: '20:30', end: '07:00' };
  const day = { enabled: true, start: '13:00', end: '15:00' };
  return inQuiet(minutesOf('21:00'), night) && inQuiet(minutesOf('06:59'), night) &&
    !inQuiet(minutesOf('07:00'), night) && !inQuiet(minutesOf('12:00'), night) &&
    inQuiet(minutesOf('14:00'), day) && !inQuiet(minutesOf('16:00'), day) &&
    !inQuiet(minutesOf('14:00'), { enabled: false, start: '13:00', end: '15:00' }) &&
    !inQuiet(minutesOf('14:00'), { enabled: true, start: '14:00', end: '14:00' });
})());
check('parseDueMinutes: AM/PM + 24h + invalid', (() => {
  return parseDueMinutes('7:30 AM') === 450 && parseDueMinutes('7:30 PM') === 1170 &&
    parseDueMinutes('12:00 AM') === 0 && parseDueMinutes('12:30 PM') === 750 &&
    parseDueMinutes('19:45') === 1185 && parseDueMinutes('nope') === null &&
    parseDueMinutes('13:00 PM') === null && parseDueMinutes('10:75') === null;
})());
check('zonedParts: UTC + America/Chicago', (() => {
  const d = new Date('2026-12-27T14:05:00Z');
  const utc = zonedParts(d, 'UTC');
  const chi = zonedParts(d, 'America/Chicago');
  return utc.date === '2026-12-27' && utc.minutes === 14 * 60 + 5 && utc.weekday === 0 &&
    chi.date === '2026-12-27' && chi.minutes === 8 * 60 + 5 && chi.hour === 8;
})());

// ---- mocked Cloudflare/Firebase environment ----
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA = JSON.stringify({
  type: 'service_account',
  client_email: 'test@family-hub-f1b11.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  token_uri: 'https://oauth2.googleapis.com/token'
});
const ENV = {
  FIREBASE_PROJECT_ID: 'family-hub-f1b11',
  FIREBASE_API_KEY: 'test-api-key',
  FAMILY_ID: 'mcvay',
  DEFAULT_TZ: 'UTC',
  FIREBASE_SERVICE_ACCOUNT: SA
};
const AUTH = {
  'kid-token': 'uid-kid',
  'parent-token': 'uid-parent'
};
const MEMBERS = {
  'uid-kid': { name: 'Clara', role: 'kid' },
  'uid-parent': { name: 'TJ', role: 'parent' }
};

function makeBackend(initial) {
  const docs = Object.assign({}, initial || {});
  const calls = { fcm: [], deletes: [], patches: [], oauth: 0 };
  let fcmResponder = null;
  function fetchMock(url, init) {
    init = init || {};
    const u = String(url);
    if (u.startsWith('https://oauth2.googleapis.com/token')) {
      calls.oauth++;
      return Promise.resolve(new Response(JSON.stringify({ access_token: 'ya29.test-token', expires_in: 3600 }), { status: 200 }));
    }
    if (u.includes('identitytoolkit.googleapis.com')) {
      const body = JSON.parse(init.body || '{}');
      const uid = AUTH[body.idToken];
      return Promise.resolve(new Response(JSON.stringify(uid ? { users: [{ localId: uid }] } : { error: { message: 'INVALID_ID_TOKEN' } }), { status: uid ? 200 : 400 }));
    }
    if (u.startsWith('https://fcm.googleapis.com/')) {
      const body = JSON.parse(init.body || '{}');
      const token = body.message && body.message.token;
      calls.fcm.push(body.message || {});
      if (fcmResponder) {
        const r = fcmResponder(token, body.message);
        if (r) return Promise.resolve(r);
      }
      return Promise.resolve(new Response(JSON.stringify({ name: 'projects/family-hub-f1b11/messages/1' }), { status: 200 }));
    }
    if (u.includes('firestore.googleapis.com')) {
      const after = u.split('/documents/')[1] || '';
      const path = after.split('/').map(decodeURIComponent).join('/');
      const method = (init.method || 'GET').toUpperCase();
      if (method === 'PATCH') {
        calls.patches.push(path);
        const body = JSON.parse(init.body || '{}');
        docs[path] = fromFsDoc({ fields: body.fields || {} });
        return Promise.resolve(new Response(JSON.stringify({ name: 'projects/family-hub-f1b11/databases/(default)/documents/' + path }), { status: 200 }));
      }
      if (method === 'DELETE') {
        calls.deletes.push(path);
        delete docs[path];
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
      }
      // GET document vs collection list
      const children = Object.keys(docs).filter(k => k.indexOf(path + '/') === 0);
      if (Object.prototype.hasOwnProperty.call(docs, path)) {
        return Promise.resolve(new Response(JSON.stringify({
          name: 'projects/family-hub-f1b11/databases/(default)/documents/' + path,
          fields: toFsFields(docs[path])
        }), { status: 200 }));
      }
      if (children.length) {
        return Promise.resolve(new Response(JSON.stringify({
          documents: children.map(k => ({
            name: 'projects/family-hub-f1b11/databases/(default)/documents/' + k,
            fields: toFsFields(docs[k])
          }))
        }), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 }));
    }
    return Promise.reject(new Error('Unexpected fetch: ' + u));
  }
  return {
    docs, calls, fetchMock,
    setFcmResponder(fn) { fcmResponder = fn; },
    req(path, body, token) {
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      return new Request('https://family-hub-notify.example/notify', {
        method: path || 'POST', headers, body: body == null ? undefined : JSON.stringify(body)
      });
    }
  };
}

// ---- POST /notify auth / role checks ----
resetTokenCache();
{
  const be = makeBackend();
  const r1 = await handleNotify(be.req(null, { familyId: 'mcvay', event: 'choreSubmitted', data: {} }), ENV, be.fetchMock);
  check('notify: missing bearer token -> 401', r1.status === 401);

  const r2 = await handleNotify(be.req(null, { familyId: 'other', event: 'choreSubmitted', data: {} }, 'kid-token'), ENV, be.fetchMock);
  check('notify: wrong familyId -> 403', r2.status === 403);

  const r3 = await handleNotify(be.req(null, { familyId: 'mcvay', event: 'choreApproved', data: {} }, 'kid-token'), ENV, be.fetchMock);
  check('notify: kid cannot send parent-only event -> 403', r3.status === 403);

  const r4 = await handleNotify(be.req(null, { familyId: 'mcvay', event: 'nope', data: {} }, 'parent-token'), ENV, be.fetchMock);
  check('notify: unknown event -> 400', r4.status === 400);

  const r5 = await handleNotify(be.req(null, { familyId: 'mcvay', event: 'choreSubmitted', data: {} }, 'bad-token'), ENV, be.fetchMock);
  check('notify: invalid Firebase ID token -> 401', r5.status === 401);

  const r6 = await route(new Request('https://family-hub-notify.example/health'), ENV, be.fetchMock);
  const h = await r6.json();
  check('health: reports configured', r6.status === 200 && h.ok && h.configured === true);

  const r7 = await route(new Request('https://family-hub-notify.example/notify', { method: 'OPTIONS' }), ENV, be.fetchMock);
  check('notify: CORS preflight 204', r7.status === 204 && r7.headers.get('Access-Control-Allow-Origin') === '*');
}

// ---- delivery to right role + payload + token pruning ----
resetTokenCache();
{
  const be = makeBackend({
    'families/mcvay/members/uid-kid': MEMBERS['uid-kid'],
    'families/mcvay/members/uid-parent': MEMBERS['uid-parent'],
    'families/mcvay/devices/tok-parent-1': { uid: 'uid-parent', role: 'parent', platform: 'android' },
    'families/mcvay/devices/tok-parent-2': { uid: 'uid-parent', role: 'parent', platform: 'android' },
    'families/mcvay/devices/tok-kid-1': { uid: 'uid-kid', role: 'kid', platform: 'android' },
    'families/mcvay/state/notifications': {
      enabled: true,
      events: { choreSubmitted: 'instant', rewardRequested: 'instant', choreApproved: 'instant', choreSentBack: 'instant', rewardApproved: 'instant', choreReminder: 'off' },
      quietHours: { enabled: false, start: '20:30', end: '07:00' },
      digestTime: '18:00', reminders: { minutesBefore: 30 }, timezone: 'UTC'
    }
  });
  be.setFcmResponder(function (token) {
    if (token === 'tok-parent-2') {
      return new Response(JSON.stringify({ error: { status: 'NOT_FOUND', message: 'Requested entity was not found.' } }), { status: 404 });
    }
    return null;
  });
  const res = await handleNotify(be.req(null, {
    familyId: 'mcvay', event: 'choreSubmitted',
    data: { submissionId: 'sub-1', title: 'Dishes', maxStars: 5 }
  }, 'kid-token'), ENV, be.fetchMock);
  const body = await res.json();
  const sentTo = be.calls.fcm.map(m => m.token);
  const m0 = be.calls.fcm[0] || {};
  check('deliver: parents notified, kid token not used', res.status === 200 && body.ok && body.sent === 1 && body.failed === 1 &&
    sentTo.indexOf('tok-parent-1') >= 0 && sentTo.indexOf('tok-parent-2') >= 0 && sentTo.indexOf('tok-kid-1') < 0);
  check('deliver: FCM payload has channel + tab + stars only text', m0.data && m0.data.tab === 'home' &&
    m0.data.event === 'choreSubmitted' && m0.android.notification.channel_id === 'family_hub' &&
    /Dishes/.test(m0.notification.body) && !/\$|dollar/i.test(m0.notification.title + m0.notification.body));
  check('deliver: dead token pruned from devices', body.pruned === 1 &&
    be.calls.deletes.indexOf('families/mcvay/devices/tok-parent-2') >= 0 &&
    !('families/mcvay/devices/tok-parent-2' in be.docs));

  const t = await handleNotify(be.req(null, { familyId: 'mcvay', event: 'test', data: {} }, 'kid-token'), ENV, be.fetchMock);
  const tb = await t.json();
  check('test event: goes to caller role only (kid)', t.status === 200 && tb.ok && tb.sent === 1 &&
    be.calls.fcm[be.calls.fcm.length - 1].token === 'tok-kid-1');
}

// ---- off / digest / quiet queueing + cron flush ----
resetTokenCache();
{
  const baseDevices = {
    'families/mcvay/members/uid-kid': MEMBERS['uid-kid'],
    'families/mcvay/members/uid-parent': MEMBERS['uid-parent'],
    'families/mcvay/devices/tok-parent-1': { uid: 'uid-parent', role: 'parent', platform: 'android' },
    'families/mcvay/devices/tok-kid-1': { uid: 'uid-kid', role: 'kid', platform: 'android' }
  };
  // off
  const offBe = makeBackend(Object.assign({}, baseDevices, {
    'families/mcvay/state/notifications': {
      enabled: true, events: { choreSubmitted: 'off' }, quietHours: { enabled: false },
      digestTime: '18:00', reminders: { minutesBefore: 30 }, timezone: 'UTC'
    }
  }));
  const offRes = await handleNotify(offBe.req(null, { familyId: 'mcvay', event: 'choreSubmitted', data: { title: 'X' } }, 'kid-token'), ENV, offBe.fetchMock);
  const offBody = await offRes.json();
  check('off: event skipped without FCM', offBody.ok && offBody.skipped === 'off' && offBe.calls.fcm.length === 0);

  // digest
  const digBe = makeBackend(Object.assign({}, baseDevices, {
    'families/mcvay/state/notifications': {
      enabled: true,
      events: { choreApproved: 'digest', choreReminder: 'off' },
      quietHours: { enabled: false, start: '20:30', end: '07:00' },
      digestTime: '00:00', reminders: { minutesBefore: 30 }, timezone: 'UTC'
    }
  }));
  const digRes = await handleNotify(digBe.req(null, { familyId: 'mcvay', event: 'choreApproved', data: { title: 'Laundry', stars: 3 } }, 'parent-token'), ENV, digBe.fetchMock);
  const digBody = await digRes.json();
  check('digest: instant hold queues item, no FCM yet', digBody.ok && digBody.queued === 'digest' && digBe.calls.fcm.length === 0);
  const cron1 = await handleCron(ENV, digBe.fetchMock, Date.parse('2026-12-27T15:00:00Z'));
  check('digest: cron at/after digestTime flushes to kid only', cron1.ok && cron1.flushedDigest === 1 && cron1.sent === 1 &&
    digBe.calls.fcm.length === 1 && digBe.calls.fcm[0].token === 'tok-kid-1' &&
    /Laundry/.test(digBe.calls.fcm[0].notification.body));
  const cron2 = await handleCron(ENV, digBe.fetchMock, Date.parse('2026-12-27T15:05:00Z'));
  const metaAfter = JSON.parse(digBe.docs['families/mcvay/notifyState/meta'].itemsJson);
  check('digest: flushed once per day, queue emptied, no repeat', cron2.ok && cron2.sent === 0 && metaAfter.length === 0 &&
    digBe.docs['families/mcvay/notifyState/meta'].lastDigestDate === '2026-12-27');

  // quiet hours queue -> flush via cron once quiet ends
  const nowMin = zonedParts(new Date(), 'UTC').minutes;
  const qs = clock(nowMin);
  const qe = nowMin >= 1439 ? '00:00' : clock(nowMin + 1);
  const quietBe = makeBackend(Object.assign({}, baseDevices, {
    'families/mcvay/state/notifications': {
      enabled: true,
      events: { choreSubmitted: 'instant', choreReminder: 'off' },
      quietHours: { enabled: true, start: qs, end: qe },
      digestTime: '23:59', reminders: { minutesBefore: 30 }, timezone: 'UTC'
    }
  }));
  const qRes = await handleNotify(quietBe.req(null, { familyId: 'mcvay', event: 'choreSubmitted', data: { title: 'Quiet chore', maxStars: 2 } }, 'kid-token'), ENV, quietBe.fetchMock);
  const qBody = await qRes.json();
  check('quiet: instant event queued during quiet hours', qBody.ok && qBody.queued === 'quiet' && quietBe.calls.fcm.length === 0);
  const quietCron = await handleCron(ENV, quietBe.fetchMock, Date.now());
  check('quiet: cron during quiet hours leaves queue alone', quietCron.flushedQuiet === 0 && quietBe.calls.fcm.length === 0);
  const later = Date.now() + 12 * 3600 * 1000;
  const flushCron = await handleCron(ENV, quietBe.fetchMock, later);
  check('quiet: cron after quiet hours flushes to parents', flushCron.flushedQuiet === 1 && flushCron.sent === 1 &&
    quietBe.calls.fcm.length === 1 && quietBe.calls.fcm[0].token === 'tok-parent-1' &&
    /Quiet chore/.test(quietBe.calls.fcm[0].notification.body));
}

// ---- chore due reminders (cron) ----
resetTokenCache();
{
  // Sunday 2026-12-27 14:00 UTC = 2:00 PM; chore due 2:30 PM, reminder 30 min before
  const now = Date.parse('2026-12-27T14:00:00Z');
  const initial = {
    'families/mcvay/members/uid-kid': MEMBERS['uid-kid'],
    'families/mcvay/members/uid-parent': MEMBERS['uid-parent'],
    'families/mcvay/devices/tok-kid-1': { uid: 'uid-kid', role: 'kid', platform: 'android' },
    'families/mcvay/devices/tok-parent-1': { uid: 'uid-parent', role: 'parent', platform: 'android' },
    'families/mcvay/state/notifications': {
      enabled: true,
      events: { choreReminder: 'instant' },
      quietHours: { enabled: false, start: '20:30', end: '07:00' },
      digestTime: '18:00', reminders: { minutesBefore: 30 }, timezone: 'UTC'
    },
    'families/mcvay/chores/c1': { title: 'Feed dog', assignee: 'clara', active: true, days: [0, 1, 2, 3, 4, 5, 6], dueTime: '2:30 PM' },
    'families/mcvay/chores/c2': { title: 'Done chore', assignee: 'clara', active: true, days: [0, 1, 2, 3, 4, 5, 6], dueTime: '2:30 PM' }
  };
  const be = makeBackend(initial);
  be.docs['families/mcvay/submissions/s1'] = { choreId: 'c2', status: 'waiting', createdAt: now - 60000 };
  const r1 = await handleCron(ENV, be.fetchMock, now);
  check('reminders: due chore sent to Clara, done chore skipped', r1.ok && r1.reminders === 1 && r1.sent === 1 &&
    be.calls.fcm.length === 1 && be.calls.fcm[0].token === 'tok-kid-1' && /Feed dog/.test(be.calls.fcm[0].notification.body));
  const r2 = await handleCron(ENV, be.fetchMock, now + 5 * 60000);
  check('reminders: same chore not reminded twice same day', r2.ok && r2.reminders === 0 && be.calls.fcm.length === 1);
  // Next day (Monday) reminder works again; different due window no send
  const r3 = await handleCron(ENV, be.fetchMock, Date.parse('2026-12-28T13:00:00Z'));
  check('reminders: too early -> none', r3.reminders === 0 && be.calls.fcm.length === 1);
}

// ---- live phone locations -> public state/tv snapshot (cron) ----
resetTokenCache();
{
  const now = Date.parse('2026-12-29T15:00:00Z');
  const baseSnap = {
    version: 1, generatedAt: '2026-12-29T14:00:00.000Z', currentPageId: 'main',
    claraStars: 12, chores: ['Dishes'], theme: { accent: '0x123456FF' },
    locations: ['Old location — 2 hr ago (1.0000, 2.0000)'],
    locationMarkers: [{ name: 'Old', lat: 1, lon: 2, updatedAt: 1, ageLabel: '2 hr ago' }],
    locationMapUrl: 'https://old.example/map.png'
  };
  const be = makeBackend({
    'families/mcvay/state/notifications': {
      enabled: true, events: { choreReminder: 'off' }, quietHours: { enabled: false },
      digestTime: '18:00', timezone: 'UTC'
    },
    'families/mcvay/state/tv': { json: JSON.stringify(baseSnap), updatedAt: now - 3600000, version: 1 },
    'families/mcvay/locations/uid-tj': { uid: 'uid-tj', name: 'Dad', role: 'parent', lat: 41.85, lon: -87.65, accuracy: 8, updatedAt: now - 30 * 60000, sharing: true },
    'families/mcvay/locations/uid-clara': { uid: 'uid-clara', name: 'Clara', role: 'kid', lat: 41.9, lon: -87.6, accuracy: 20, updatedAt: now - 2 * 3600000, sharing: true },
    'families/mcvay/locations/uid-off': { uid: 'uid-off', name: 'Hidden', role: 'parent', lat: 41.0, lon: -87.0, updatedAt: now, sharing: false },
    'families/mcvay/locations/uid-bad': { uid: 'uid-bad', name: 'Bad', role: 'kid', lat: 999, lon: 0, updatedAt: now, sharing: true }
  });
  const r = await handleCron(ENV, be.fetchMock, now);
  const tvDoc = be.docs['families/mcvay/state/tv'];
  const snap = JSON.parse(tvDoc.json);
  const tjLine = snap.locations.find(l => l.indexOf('Dad ') === 0);
  const claraLine = snap.locations.find(l => l.indexOf('Clara ') === 0);
  const tjMarker = snap.locationMarkers.find(m => m.name === 'Dad');
  const claraMarker = snap.locationMarkers.find(m => m.name === 'Clara');
  check('locations: cron mirrors live sharing locations into state/tv (skips stopped/invalid, TV-safe)',
    r.ok && r.locations === 2 && r.tvUpdated === true && tvDoc.version === 1 &&
    tvDoc.updatedAt === now && snap.currentPageId === 'main' && snap.claraStars === 12 &&
    Array.isArray(snap.locations) && snap.locations.length === 2 &&
    tjLine === 'Dad — 30 min ago (41.8500, -87.6500)' &&
    claraLine === 'Clara — 2 hr ago (41.9000, -87.6000)' &&
    snap.locationMarkers.length === 2 && tjMarker && claraMarker &&
    tjMarker.lat === 41.85 && tjMarker.lon === -87.65 && tjMarker.ageLabel === '30 min ago' &&
    claraMarker.lat === 41.9 && claraMarker.ageLabel === '2 hr ago' &&
    /staticmap\.openstreetmap\.de/.test(snap.locationMapUrl) &&
    /41\.85000,-87\.65000/.test(decodeURIComponent(snap.locationMapUrl)) &&
    !/uid-tj|uid-clara|Hidden|999|Old location|old\.example/.test(JSON.stringify(snap)) &&
    !/\$|dollar|starValue/i.test(tvDoc.json) &&
    be.calls.patches.indexOf('families/mcvay/state/tv') >= 0);

  const patchesBefore = be.calls.patches.length;
  const r2 = await handleCron(ENV, be.fetchMock, now);
  check('locations: unchanged snapshot skips state/tv write', r2.ok && r2.tvUpdated === false &&
    r2.locations === 2 && be.calls.patches.length === patchesBefore);

  be.docs['families/mcvay/locations/uid-tj'].sharing = false;
  be.docs['families/mcvay/locations/uid-clara'].sharing = false;
  const r3 = await handleCron(ENV, be.fetchMock, now + 5 * 60000);
  const snap3 = JSON.parse(be.docs['families/mcvay/state/tv'].json);
  check('locations: stopping sharing clears stale TV locations + map but keeps hub fields',
    r3.ok && r3.tvUpdated === true && r3.locations === 0 &&
    snap3.locations.length === 0 && snap3.locationMarkers.length === 0 &&
    snap3.locationMapUrl === '' && snap3.currentPageId === 'main' && snap3.claraStars === 12);

  const be2 = makeBackend({
    'families/mcvay/state/notifications': { enabled: true, events: { choreReminder: 'off' }, quietHours: { enabled: false }, timezone: 'UTC' },
    'families/mcvay/locations/uid-tj': { uid: 'uid-tj', name: 'Dad', role: 'parent', lat: 41.85, lon: -87.65, updatedAt: now, sharing: true }
  });
  const r4 = await handleCron(ENV, be2.fetchMock, now);
  check('locations: cron does not invent state/tv before a parent publishes a hub snapshot',
    r4.ok && r4.tvSkipped === 'no-tv' && !('families/mcvay/state/tv' in be2.docs));

  const many = locationSnapshot(Array.from({ length: 12 }, (_, i) => ({
    name: 'Person ' + i, lat: 40 + i * 0.01, lon: -87, updatedAt: now - 5 * 60000, sharing: true
  })), now);
  check('locations: snapshot caps map markers at 10 and keeps TV-safe fields',
    many.locationMarkers.length === 10 && many.locations.length === 12 &&
    /min ago/.test(many.locations[0]) && /zoom=12/.test(many.locationMapUrl));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
