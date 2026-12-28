/* media-worker — Family Hub photo uploads (Cloudflare Worker + KV).
   Parents only. Stores compressed images in KV and returns a public URL.
   No secrets in code. Uses Firebase ID token verification (Identity Toolkit)
   and Firestore REST member lookup with the same user token (rules allow).

   POST /upload?familyId=<id>&kind=backgrounds|photos  (Authorization: Bearer <Firebase ID token>)
     Body: image bytes (jpeg/png/webp/gif), <= 5 MB
     Returns: { ok:true, url, key }

   GET /f/<key>
     Returns the stored image with long public cache headers.

   Env vars: FIREBASE_PROJECT_ID, FIREBASE_API_KEY, FAMILY_ID
   KV binding: MEDIA (wrangler.toml)

   Never stores or serves dollar values. */
'use strict';

const FS_ROOT = 'https://firestore.googleapis.com/v1/projects';
const IDENTITY_ROOT = 'https://identitytoolkit.googleapis.com/v1';
const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif'
};

function cors(extra) {
  return Object.assign({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400'
  }, extra || {});
}
function json(data, status, extra) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: cors(Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, extra || {}))
  });
}
function text(msg, status, extra) {
  return new Response(String(msg || ''), { status: status || 200, headers: cors(extra || {}) });
}
function randId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}
function fromFsValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return !!v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('nullValue' in v) return null;
  if ('mapValue' in v) {
    const out = {}; const f = (v.mapValue && v.mapValue.fields) || {};
    Object.keys(f).forEach(k => { out[k] = fromFsValue(f[k]); }); return out;
  }
  if ('arrayValue' in v) return ((v.arrayValue && v.arrayValue.values) || []).map(fromFsValue);
  return null;
}
function fromFsDoc(doc) {
  const out = {}; const f = (doc && doc.fields) || {};
  Object.keys(f).forEach(k => { out[k] = fromFsValue(f[k]); });
  return out;
}

async function verifyUser(env, idToken, fetchImpl) {
  if (!env.FIREBASE_API_KEY) throw new Error('NOT_CONFIGURED');
  const res = await fetchImpl(IDENTITY_ROOT + '/accounts:lookup?key=' + encodeURIComponent(env.FIREBASE_API_KEY), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: idToken })
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  const user = data && data.users && data.users[0];
  return user && user.localId ? user.localId : null;
}
async function getMember(env, familyId, uid, idToken, fetchImpl) {
  const url = FS_ROOT + '/' + encodeURIComponent(env.FIREBASE_PROJECT_ID) +
    '/databases/(default)/documents/families/' + encodeURIComponent(familyId) +
    '/members/' + encodeURIComponent(uid) + '?key=' + encodeURIComponent(env.FIREBASE_API_KEY);
  const res = await fetchImpl(url, { headers: { Authorization: 'Bearer ' + idToken } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('MEMBER_LOOKUP_' + res.status);
  return fromFsDoc(await res.json());
}

async function handleUpload(request, env, fetchImpl) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors() });
  if (request.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405);
  if (!env || !env.FIREBASE_PROJECT_ID || !env.FIREBASE_API_KEY || !env.FAMILY_ID) {
    return json({ ok: false, error: 'Media worker is not configured.' }, 500);
  }
  if (!env.MEDIA) return json({ ok: false, error: 'Media storage is not configured (missing KV binding MEDIA).' }, 500);

  const url = new URL(request.url || 'https://worker.local/upload');
  const familyId = String(url.searchParams.get('familyId') || '').trim();
  const kind = String(url.searchParams.get('kind') || '').trim().toLowerCase();
  if (familyId !== env.FAMILY_ID) return json({ ok: false, error: 'Forbidden' }, 403);
  if (kind !== 'backgrounds' && kind !== 'photos') return json({ ok: false, error: 'Invalid kind' }, 400);

  const auth = request.headers.get('Authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  if (!m) return json({ ok: false, error: 'Sign in required' }, 401);

  const uid = await verifyUser(env, m[1], fetchImpl);
  if (!uid) return json({ ok: false, error: 'Invalid sign-in token' }, 401);

  let member;
  try { member = await getMember(env, familyId, uid, m[1], fetchImpl); }
  catch (e) { return json({ ok: false, error: 'Could not verify account' }, 500); }
  if (!member || member.role !== 'parent') return json({ ok: false, error: 'Parent account required' }, 403);

  const contentType = String(request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  const ext = ALLOWED[contentType];
  if (!ext) return json({ ok: false, error: 'Only JPEG, PNG, WebP, or GIF images are allowed.' }, 400);

  const body = await request.arrayBuffer();
  if (!body || body.byteLength === 0) return json({ ok: false, error: 'Empty upload' }, 400);
  if (body.byteLength > MAX_BYTES) return json({ ok: false, error: 'Photo is too large (max 5 MB after compression).' }, 413);

  const key = kind + '/' + randId() + '.' + ext;
  await env.MEDIA.put(key, body, {
    httpMetadata: { contentType: contentType },
    customMetadata: { familyId: familyId, kind: kind, uploadedBy: uid, uploadedAt: new Date().toISOString() }
  });

  const publicUrl = new URL('/f/' + key, url.origin).toString();
  return json({ ok: true, url: publicUrl, key: key });
}

async function handleGetFile(request, env, key) {
  if (!env.MEDIA) return text('Not configured', 500);
  const obj = await env.MEDIA.get(key, { type: 'stream' });
  if (!obj) return text('Not found', 404, { 'Cache-Control': 'no-store' });
  const ct = (obj.httpMetadata && obj.httpMetadata.contentType) || 'application/octet-stream';
  return new Response(obj.body, {
    status: 200,
    headers: cors({
      'Content-Type': ct,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff'
    })
  });
}

export async function handleRequest(request, env, deps) {
  const fetchImpl = (deps && deps.fetch) || fetch;
  const url = new URL(request.url || 'https://worker.local/');
  const path = url.pathname || '/';

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors() });
  if (request.method === 'GET' && (path === '/' || path === '/health')) {
    return json({ ok: true, service: 'family-hub-media', configured: !!(env && env.MEDIA && env.FIREBASE_PROJECT_ID) });
  }
  if (request.method === 'GET' && path.startsWith('/f/')) {
    const key = decodeURIComponent(path.slice(3)).replace(/^\/+/, '');
    if (!key || key.includes('..')) return text('Not found', 404);
    return handleGetFile(request, env, key);
  }
  if (path === '/upload' || path.endsWith('/upload')) {
    return handleUpload(request, env, fetchImpl);
  }
  return json({ ok: false, error: 'Not found' }, 404);
}

export default {
  async fetch(request, env) {
    try { return await handleRequest(request, env, { fetch }); }
    catch (e) { return json({ ok: false, error: 'Server error' }, 500); }
  }
};
