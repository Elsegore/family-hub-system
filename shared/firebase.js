/* Family Hub Firebase adapter — live Auth + Firestore onSnapshot sync.
   Demo mode (FAMILY_HUB_CONFIG.DEMO_MODE !== false) never loads the SDK;
   shared/core.js localStorage stays in charge.

   Live mode (DEMO_MODE: false + shared/firebase-config.js filled in):
   - Email/password sign-in. Member profile is families/{FAMILY_ID}/members/{uid}
     with { name, role: 'parent' | 'kid' | 'tv', avatar }.
   - onSnapshot listeners keep theme, hub, chores, submissions, rewards,
     rewardRequests, clara/profile, history and members in sync.
   - Writes mirror shared/core.js rules: parents approve/edit theme/hub/chores/
     rewards; Clara (kid) can only submit chores + request rewards; TV reads only.
   - Parents also publish the TV-safe hub snapshot to state/tv (public read)
     so the Roku hub worker can serve /hub.json within a minute.
   - No dollar values are stored or written anywhere. */
(function(){
'use strict';
var FH = window.FamilyHub;
var CFG = window.FAMILY_HUB_CONFIG || {};
var SDK_BASE = 'https://www.gstatic.com/firebasejs/10.12.2/';
var SDK_SCRIPTS = [
  SDK_BASE + 'firebase-app-compat.js',
  SDK_BASE + 'firebase-auth-compat.js',
  SDK_BASE + 'firebase-firestore-compat.js'
];

var app = null, auth = null, db = null, sdkPromise = null;
var started = false, options = {};
var currentUser = null, currentMember = null, memberLoadingFor = null;
var liveState = null;
var listeners = [];
var meta = { themeExists:false, gotTheme:false, gotChores:false, gotRewards:false };
var emitScheduled = false;
var lastErrorText = '', lastErrorAt = 0;

function clone(o){ return JSON.parse(JSON.stringify(o)); }
function clean(o){ return JSON.parse(JSON.stringify(o)); }

function enabled(){ return !!(CFG && CFG.DEMO_MODE === false); }

function configError(){
  if (!enabled()) return '';
  var f = CFG.firebase || {};
  if (!f.apiKey || f.apiKey === 'PASTE_ME')
    return 'Firebase apiKey is missing. Copy shared/firebase-config.example.js to shared/firebase-config.js and paste your web config.';
  if (!f.projectId || f.projectId === 'PASTE_ME')
    return 'Firebase projectId is missing in shared/firebase-config.js.';
  if (!f.appId || f.appId === 'PASTE_ME')
    return 'Firebase appId is missing in shared/firebase-config.js.';
  if (!CFG.FAMILY_ID)
    return 'FAMILY_ID is missing in shared/firebase-config.js (the doc id under families/).';
  return '';
}

function loadScript(src){
  return new Promise(function(resolve, reject){
    var s = document.createElement('script');
    s.src = src;
    s.async = false;
    s.onload = function(){ resolve(); };
    s.onerror = function(){ reject(new Error('Could not load the Firebase SDK. Check the internet connection and try again.')); };
    document.head.appendChild(s);
  });
}

function loadSdk(){
  if (sdkPromise) return sdkPromise;
  sdkPromise = SDK_SCRIPTS.reduce(function(p, src){
    return p.then(function(){ return loadScript(src); });
  }, Promise.resolve()).then(function(){
    if (typeof window.firebase === 'undefined') throw new Error('Firebase SDK failed to load.');
    if (window.firebase.apps && window.firebase.apps.length) app = window.firebase.apps[0];
    else app = window.firebase.initializeApp(CFG.firebase);
    auth = window.firebase.auth();
    db = window.firebase.firestore();
  });
  return sdkPromise;
}

function famRef(){ return db.collection('families').doc(CFG.FAMILY_ID); }
function col(name){ return famRef().collection(name); }
function docObj(d){ var o = d.data() || {}; o.id = d.id; return o; }
function byCreatedDesc(a, b){ return (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0); }

function normalizeTheme(t){
  var base = clone(FH.THEME_PRESETS.mint);
  if (!t) return base;
  var out = Object.assign(base, t);
  if (!out.background || !out.background.type || !out.background.value) {
    out.background = { type:'gradient', value:'linear-gradient(160deg,'+out.bg+','+out.bg2+')', overlay:0 };
  }
  if (out.background.overlay == null) out.background.overlay = 0;
  return out;
}

function normalizeHub(h){
  var base = FH.seedState().hub;
  var out = Object.assign({}, base, h || {});
  out.slideshow = Object.assign({}, base.slideshow, (h && h.slideshow) || {});
  out.nightDim = Object.assign({}, base.nightDim, (h && h.nightDim) || {});
  if (!Array.isArray(out.shopping)) out.shopping = [];
  var rawPages = Array.isArray(out.pages) ? out.pages : [];
  var seen = {};
  var pages = [];
  rawPages.forEach(function(p){
    if (!p || typeof p !== 'object') return;
    var id = typeof p.id === 'string' ? p.id.trim() : '';
    if (!id || seen[id]) return;
    seen[id] = true;
    pages.push(Object.assign({}, p, { id: id }));
  });
  if (!pages.length) pages = base.pages.map(function(p){ return JSON.parse(JSON.stringify(p)); });
  // Main hub is protected: it always exists and always stays first.
  var mainPg = pages.find(function(p){ return p.id === 'main'; });
  if (!mainPg) {
    mainPg = JSON.parse(JSON.stringify(base.pages[0]));
    pages.unshift(mainPg);
  } else if (pages[0].id !== 'main') {
    pages = [mainPg].concat(pages.filter(function(p){ return p.id !== 'main'; }));
  }
  out.pages = pages;
  var G = (typeof window !== 'undefined') ? window.FamilyHubGrid : null;
  if (G) {
    out.pages = out.pages.map(function(p){
      p = Object.assign({}, p);
      var lay = (p.type === 'slideshow') ? [] : G.layoutForPage(p);
      p.layout = lay;
      if (lay.length) p.widgets = G.widgetsOf(lay);
      if (!Array.isArray(p.widgets)) p.widgets = [];
      return p;
    });
  }
  var cur = out.pages.find(function(p){ return p.id === out.currentPageId; }) || out.pages[0];
  if (cur) {
    out.currentPageId = cur.id;
    out.currentPage = cur.name || '';
    out.widgets = (cur.widgets || []).slice();
    out.layout = (cur.layout || []).map(function(e){ return { widget:e.widget, col:e.col, row:e.row, w:e.w, h:e.h }; });
  }
  return out;
}

function normalizeShop(d){
  var out = { priceOverrides:{}, hidden:[] };
  if (d && typeof d === 'object') {
    if (d.priceOverrides && typeof d.priceOverrides === 'object') {
      Object.keys(d.priceOverrides).forEach(function(k){
        var n = Number(d.priceOverrides[k]);
        if (isFinite(n) && n > 0) out.priceOverrides[k] = Math.round(n);
      });
    }
    if (Array.isArray(d.hidden)) out.hidden = d.hidden.filter(function(x){ return typeof x === 'string'; });
  }
  return out;
}

function blankState(){
  var seed = FH.seedState();
  return {
    version: 1,
    familyName: CFG.FAMILY_NAME || 'Family',
    members: [],
    clara: { stars:0, streakDays:0, avatar: (seed.clara.avatar || FH.defaultAvatar()) },
    shop: { priceOverrides:{}, hidden:[] },
    notifications: FH.defaultNotificationSettings(),
    timers: FH.defaultTimers(),
    chores: [],
    submissions: [],
    rewards: [],
    rewardRequests: [],
    history: [],
    locations: [],
    theme: normalizeTheme(null),
    hub: normalizeHub(seed.hub),
    calendarDemo: seed.calendarDemo
  };
}

function errorText(e){
  if (!e) return 'Something went wrong.';
  var code = e.code || '';
  if (code === 'permission-denied')
    return 'Permission denied. Check firestore.rules and that this account has the right role.';
  if (code === 'unauthenticated') return 'Please sign in again.';
  if (code === 'unavailable') return 'No connection to Firestore. Check Wi-Fi and try again.';
  if (code === 'failed-precondition') return 'Firestore needs an index or setup step. Check the console.';
  return e.message || String(e);
}

function authErrorMessage(e){
  var code = (e && e.code) || '';
  var map = {
    'auth/invalid-email': 'That email address looks wrong.',
    'auth/user-disabled': 'That account is disabled.',
    'auth/user-not-found': 'No account with that email. Create it in Firebase Auth first.',
    'auth/wrong-password': 'Wrong password. Try again.',
    'auth/invalid-credential': 'Email or password is wrong. Try again.',
    'auth/invalid-login-credentials': 'Email or password is wrong. Try again.',
    'auth/too-many-requests': 'Too many tries. Wait a minute and try again.',
    'auth/network-request-failed': 'No internet connection. Check Wi-Fi and try again.',
    'auth/operation-not-allowed': 'Email/password sign-in is not enabled in Firebase Auth.'
  };
  return map[code] || (e && e.message) || 'Sign-in failed.';
}

function reportError(msg){
  var now = Date.now();
  if (msg === lastErrorText && now - lastErrorAt < 5000) return;
  lastErrorText = msg; lastErrorAt = now;
  if (options.onError) options.onError(msg);
}

function scheduleEmit(){
  if (emitScheduled) return;
  emitScheduled = true;
  Promise.resolve().then(function(){
    emitScheduled = false;
    if (liveState && currentMember && options.onState) options.onState(liveState);
  });
}

function detachListeners(){
  listeners.forEach(function(unsub){ try { unsub(); } catch (e) {} });
  listeners = [];
}

function attachListeners(){
  detachListeners();
  var f = famRef();
  function onErr(e){ reportError(errorText(e)); }

  listeners.push(f.onSnapshot(function(doc){
    if (doc.exists && doc.data().name) liveState.familyName = doc.data().name;
    scheduleEmit();
  }, onErr));

  listeners.push(f.collection('members').onSnapshot(function(qs){
    liveState.members = qs.docs.map(docObj);
    scheduleEmit();
  }, onErr));

  listeners.push(f.collection('state').doc('theme').onSnapshot(function(doc){
    meta.gotTheme = true;
    meta.themeExists = doc.exists;
    liveState.theme = normalizeTheme(doc.exists ? doc.data() : null);
    scheduleEmit();
  }, onErr));

  listeners.push(f.collection('state').doc('hub').onSnapshot(function(doc){
    liveState.hub = normalizeHub(doc.exists ? doc.data() : null);
    scheduleEmit();
  }, onErr));

  listeners.push(f.collection('state').doc('shop').onSnapshot(function(doc){
    liveState.shop = normalizeShop(doc.exists ? doc.data() : null);
    scheduleEmit();
  }, onErr));

  listeners.push(f.collection('state').doc('notifications').onSnapshot(function(doc){
    liveState.notifications = FH.normalizeNotificationSettings(doc.exists ? doc.data() : null);
    scheduleEmit();
  }, onErr));

  listeners.push(f.collection('state').doc('timers').onSnapshot(function(doc){
    liveState.timers = doc.exists ? FH.normalizeTimers((doc.data() || {}).timers) : FH.defaultTimers();
    scheduleEmit();
  }, onErr));

  listeners.push(f.collection('chores').onSnapshot(function(qs){
    meta.gotChores = true;
    liveState.chores = qs.docs.map(docObj);
    scheduleEmit();
  }, onErr));

  listeners.push(f.collection('rewards').onSnapshot(function(qs){
    meta.gotRewards = true;
    liveState.rewards = qs.docs.map(docObj);
    scheduleEmit();
  }, onErr));

  listeners.push(f.collection('submissions').onSnapshot(function(qs){
    liveState.submissions = qs.docs.map(docObj).sort(byCreatedDesc);
    scheduleEmit();
  }, onErr));

  listeners.push(f.collection('rewardRequests').onSnapshot(function(qs){
    liveState.rewardRequests = qs.docs.map(docObj).sort(byCreatedDesc);
    scheduleEmit();
  }, onErr));

  listeners.push(f.collection('clara').doc('profile').onSnapshot(function(doc){
    var d = doc.exists ? doc.data() : null;
    liveState.clara = {
      stars: Number((d && d.stars) || 0),
      streakDays: Number((d && d.streakDays) || 0)
    };
    if (d && d.avatar) liveState.clara.avatar = d.avatar;
    if (!liveState.clara.avatar) liveState.clara.avatar = FH.defaultAvatar();
    scheduleEmit();
  }, onErr));

  listeners.push(f.collection('history').onSnapshot(function(qs){
    liveState.history = qs.docs.map(docObj).sort(byCreatedDesc);
    scheduleEmit();
  }, onErr));

  listeners.push(f.collection('locations').onSnapshot(function(qs){
    liveState.locations = qs.docs.map(docObj);
    scheduleEmit();
  }, onErr));
}

function handleUser(user){
  currentUser = user || null;
  if (!user){
    currentMember = null;
    memberLoadingFor = null;
    liveState = null;
    detachListeners();
    if (options.onAuth) options.onAuth({ user:null, member:null });
    return;
  }
  var myUid = user.uid;
  if (currentMember && currentMember.id === myUid) return; // already attached
  if (memberLoadingFor === myUid) return;                 // fetch already in flight
  memberLoadingFor = myUid;
  famRef().collection('members').doc(myUid).get().then(function(doc){
    if (memberLoadingFor !== myUid) return; // signed out or changed meanwhile
    memberLoadingFor = null;
    if (!doc.exists){
      currentMember = null;
      liveState = null;
      detachListeners();
      if (options.onAuth) options.onAuth({ user:user, member:null, error:'no-member' });
      return;
    }
    currentMember = Object.assign({ id: myUid }, doc.data());
    liveState = blankState();
    meta = { themeExists:false, gotTheme:false, gotChores:false, gotRewards:false };
    attachListeners();
    if (options.onAuth) options.onAuth({ user:user, member:currentMember });
    scheduleEmit();
  }).catch(function(e){
    if (memberLoadingFor !== myUid) return;
    memberLoadingFor = null;
    currentMember = null;
    liveState = null;
    detachListeners();
    var msg = (e && e.code === 'permission-denied')
      ? 'Could not read your member profile. Make sure firestore.rules is published and that families/{FAMILY_ID}/members/{your UID} exists with your role.'
      : errorText(e);
    if (options.onAuth) options.onAuth({ user:user, member:null, error:msg });
  });
}

function init(opts){
  options = opts || {};
  if (!enabled()) return Promise.resolve(false);
  var cfgErr = configError();
  if (cfgErr) return Promise.reject(new Error(cfgErr));
  if (started) return Promise.resolve(true);
  started = true;
  return loadSdk().then(function(){
    auth.onAuthStateChanged(function(user){ handleUser(user); });
    return true;
  }).catch(function(e){
    started = false;
    sdkPromise = null;
    throw e;
  });
}

function signIn(email, password){
  if (!auth) return Promise.reject(new Error('Firebase is not ready yet. Reload and try again.'));
  return auth.signInWithEmailAndPassword(String(email || '').trim(), String(password || ''))
    .catch(function(e){ throw new Error(authErrorMessage(e)); });
}

function signOut(){
  detachListeners();
  currentMember = null;
  memberLoadingFor = null;
  liveState = null;
  return auth ? auth.signOut() : Promise.resolve();
}

function roleError(roles, message){
  if (!currentMember) return new Error('Sign in first.');
  if (roles.indexOf(currentMember.role) === -1) return new Error(message || 'You do not have permission to do that.');
  return null;
}

/* ---------- Writes (mirror core.js rules; Firestore rules enforce too) ---------- */

function saveTheme(theme){
  var e = roleError(['parent'], 'Only a parent can change the theme.');
  if (e) return Promise.reject(e);
  return col('state').doc('theme').set(clean(normalizeTheme(theme)));
}

function saveHub(hub){
  var e = roleError(['parent'], 'Only a parent can control the TV hub.');
  if (e) return Promise.reject(e);
  return col('state').doc('hub').set(clean(normalizeHub(hub)));
}

function saveChore(chore){
  var e = roleError(['parent'], 'Only a parent can edit chores.');
  if (e) return Promise.reject(e);
  if (!chore || !chore.id) return Promise.reject(new Error('Chore id missing.'));
  return col('chores').doc(chore.id).set(clean(chore));
}

function deleteChore(id){
  var e = roleError(['parent'], 'Only a parent can edit chores.');
  if (e) return Promise.reject(e);
  return col('chores').doc(id).delete();
}

function saveReward(reward){
  var e = roleError(['parent'], 'Only a parent can edit rewards.');
  if (e) return Promise.reject(e);
  if (!reward || !reward.id) return Promise.reject(new Error('Reward id missing.'));
  return col('rewards').doc(reward.id).set(clean(reward));
}

function deleteReward(id){
  var e = roleError(['parent'], 'Only a parent can edit rewards.');
  if (e) return Promise.reject(e);
  return col('rewards').doc(id).delete();
}

function createSubmission(sub){
  var e = roleError(['kid'], 'Only Clara can submit chores.');
  if (e) return Promise.reject(e);
  if (!sub || !sub.choreId) return Promise.reject(new Error('Chore not found.'));
  var subs = col('submissions');
  return subs.get().then(function(qs){
    var dup = qs.docs.some(function(d){
      var x = d.data() || {};
      return x.choreId === sub.choreId && x.status === 'waiting';
    });
    if (dup) throw new Error('Already waiting for a parent to rate.');
    var id = sub.id || ('sub-' + Date.now());
    return subs.doc(id).set(clean({
      choreId: sub.choreId,
      title: sub.title,
      kidId: currentMember.id,
      status: 'waiting',
      submittedAt: sub.submittedAt || 'Just now',
      maxStars: Number(sub.maxStars) || 0,
      createdAt: Date.now()
    })).then(function(){ return { ok:true, id:id }; });
  });
}

function approveSubmission(submissionId, starsAwarded){
  var e = roleError(['parent'], 'Only a parent can approve.');
  if (e) return Promise.reject(e);
  var f = famRef();
  return db.runTransaction(function(tx){
    var subRef = f.collection('submissions').doc(submissionId);
    var claraRef = f.collection('clara').doc('profile');
    var histRef = f.collection('history').doc();
    return tx.get(subRef).then(function(subDoc){
      if (!subDoc.exists) throw new Error('Nothing waiting with that id.');
      var sub = subDoc.data();
      if (sub.status !== 'waiting') throw new Error('Already rated or sent back.');
      return tx.get(claraRef).then(function(claraDoc){
        var cur = claraDoc.exists ? (Number(claraDoc.data().stars) || 0) : 0;
        var streak = claraDoc.exists ? (Number(claraDoc.data().streakDays) || 0) : 0;
        var stars = Math.max(0, Math.min(Number(sub.maxStars) || 0, Math.round(Number(starsAwarded) || 0)));
        tx.update(subRef, {
          status: 'approved',
          starsAwarded: stars,
          approvedBy: currentMember.id,
          approvedAt: Date.now()
        });
        tx.set(claraRef, { stars: cur + stars, streakDays: streak }, { merge:true });
        tx.set(histRef, {
          text: (sub.title || 'Chore') + ' approved +' + stars + ' stars',
          at: 'Just now',
          createdAt: Date.now(),
          by: currentMember.id
        });
        return { ok:true, starsAwarded:stars, balance:cur + stars };
      });
    });
  });
}

function sendBackSubmission(submissionId, message){
  var e = roleError(['parent'], 'Only a parent can send back.');
  if (e) return Promise.reject(e);
  var subRef = col('submissions').doc(submissionId);
  return db.runTransaction(function(tx){
    return tx.get(subRef).then(function(subDoc){
      if (!subDoc.exists) throw new Error('Nothing waiting with that id.');
      if (subDoc.data().status !== 'waiting') throw new Error('Already rated or sent back.');
      tx.update(subRef, {
        status: 'sent-back',
        message: message || 'Try again, please.',
        reviewedBy: currentMember.id,
        reviewedAt: Date.now()
      });
      return { ok:true };
    });
  });
}

function createRewardRequest(req){
  var e = roleError(['kid'], 'Only Clara can request rewards.');
  if (e) return Promise.reject(e);
  if (!req || !req.rewardId) return Promise.reject(new Error('Reward not found.'));
  var f = famRef();
  return f.collection('rewardRequests').get().then(function(qs){
    var dup = qs.docs.some(function(d){
      var x = d.data() || {};
      return x.rewardId === req.rewardId && x.status === 'waiting';
    });
    if (dup) throw new Error('Already waiting for a parent to approve that reward.');
    return db.runTransaction(function(tx){
      var rewardRef = f.collection('rewards').doc(req.rewardId);
      var claraRef = f.collection('clara').doc('profile');
      return tx.get(rewardRef).then(function(rDoc){
        var r = null, itemId = null;
        if (rDoc.exists) {
          r = rDoc.data();
          if (r.active === false) throw new Error('Reward not found.');
        } else {
          // Monster Pack catalog item (not seeded into rewards/)
          var it = FH.findCatalogItem(liveState, req.rewardId);
          if (!it) throw new Error('Reward not found.');
          r = it;
          itemId = req.rewardId;
        }
        return tx.get(claraRef).then(function(cDoc){
          var data = cDoc.exists ? (cDoc.data() || {}) : {};
          var cur = Number(data.stars) || 0;
          var cost = Number(r.stars) || 0;
          if (itemId && data.avatar && Array.isArray(data.avatar.owned) && data.avatar.owned.indexOf(itemId) >= 0)
            throw new Error('You already own that item.');
          if (cur < cost) throw new Error('Not enough stars yet.');
          var id = req.id || ('req-' + Date.now());
          var doc = {
            rewardId: req.rewardId,
            title: r.title,
            stars: cost,
            kidId: currentMember.id,
            status: 'waiting',
            createdAt: Date.now()
          };
          if (itemId) doc.itemId = itemId;
          tx.set(f.collection('rewardRequests').doc(id), clean(doc));
          return { ok:true, id:id };
        });
      });
    });
  });
}

function approveRewardRequest(requestId){
  var e = roleError(['parent'], 'Only a parent can approve rewards.');
  if (e) return Promise.reject(e);
  var f = famRef();
  return db.runTransaction(function(tx){
    var reqRef = f.collection('rewardRequests').doc(requestId);
    var claraRef = f.collection('clara').doc('profile');
    var histRef = f.collection('history').doc();
    return tx.get(reqRef).then(function(reqDoc){
      if (!reqDoc.exists) throw new Error('Nothing waiting with that id.');
      var req = reqDoc.data();
      if (req.status !== 'waiting') throw new Error('Nothing waiting with that id.');
      return tx.get(claraRef).then(function(claraDoc){
        var cur = claraDoc.exists ? (Number(claraDoc.data().stars) || 0) : 0;
        var streak = claraDoc.exists ? (Number(claraDoc.data().streakDays) || 0) : 0;
        var cost = Number(req.stars) || 0;
        if (cur < cost) throw new Error('Not enough stars.');
        var av = (claraDoc.exists && claraDoc.data().avatar) ? claraDoc.data().avatar : (liveState.clara && liveState.clara.avatar) || FH.defaultAvatar();
        if (!Array.isArray(av.owned)) av.owned = [];
        if (req.itemId && av.owned.indexOf(req.itemId) < 0) av.owned.push(req.itemId);
        tx.update(reqRef, {
          status: 'approved',
          approvedBy: currentMember.id,
          approvedAt: Date.now()
        });
        tx.set(claraRef, { stars: cur - cost, streakDays: streak, avatar: av }, { merge:true });
        tx.set(histRef, {
          text: 'Reward: ' + (req.title || 'Reward') + ' -' + cost + ' stars',
          at: 'Just now',
          createdAt: Date.now(),
          by: currentMember.id
        });
        return { ok:true, balance:cur - cost };
      });
    });
  });
}

/* Parent-only: set Clara's star balance directly (anytime). Logged to history. */
function setStars(total){
  var e = roleError(['parent'], 'Only a parent can change stars.');
  if (e) return Promise.reject(e);
  var n = Number(total);
  if (total === '' || total == null || !isFinite(n) || n < 0) return Promise.reject(new Error('Enter 0 or more stars.'));
  n = Math.max(0, Math.min(1000000, Math.round(n)));
  var f = famRef();
  return db.runTransaction(function(tx){
    var claraRef = f.collection('clara').doc('profile');
    var histRef = f.collection('history').doc();
    return tx.get(claraRef).then(function(claraDoc){
      var cur = claraDoc.exists ? (Number(claraDoc.data().stars) || 0) : 0;
      var streak = claraDoc.exists ? (Number(claraDoc.data().streakDays) || 0) : 0;
      tx.set(claraRef, { stars: n, streakDays: streak }, { merge:true });
      if (n !== cur) {
        var diff = n - cur;
        tx.set(histRef, {
          text: 'Stars adjusted ' + (diff > 0 ? '+' : '') + diff + ' (now ' + n + ' stars)',
          at: 'Just now',
          createdAt: Date.now(),
          by: currentMember.id
        });
      }
      return { ok:true, balance:n, delta:n - cur };
    });
  });
}

/* ---- Monster avatar (Clara-only changes: monster, color, equipped).
   Only these avatar fields may change; equipped items must already be owned. */
function avatarPatch(partial){
  var allowedTop=['monster','color'];
  var allowedEquip=['hats','clothes','face','props','pets','backdrops'];
  var out={};
  Object.keys(partial||{}).forEach(function(k){
    if (allowedTop.indexOf(k)>=0) out['avatar.'+k]=partial[k];
    else if (k.indexOf('avatar.equipped.')===0){
      var cat=k.split('.')[2];
      if (allowedEquip.indexOf(cat)<0) throw new Error('Bad equipped category: '+cat);
      out[k]=partial[k];
    } else throw new Error('Bad avatar field: '+k);
  });
  return out;
}
function setAvatar(partial){
  var e = roleError(['kid'], 'Only Clara can change her monster.');
  if (e) return Promise.reject(e);
  var patch;
  try { patch = avatarPatch(partial || {}); } catch (err) { return Promise.reject(err); }
  if (!Object.keys(patch).length) return Promise.resolve({ ok:true });
  return col('clara').doc('profile').get().then(function(doc){
    var cur = doc.exists ? (doc.data() || {}) : {};
    var av = (cur.avatar && typeof cur.avatar === 'object') ? cur.avatar : (liveState.clara && liveState.clara.avatar) || FH.defaultAvatar();
    var next = { monster: av.monster || 'pip', color: av.color || null,
      equipped: { hats: av.equipped && av.equipped.hats ? av.equipped.hats : null,
        clothes: av.equipped && av.equipped.clothes ? av.equipped.clothes : null,
        face: av.equipped && av.equipped.face ? av.equipped.face : null,
        props: av.equipped && av.equipped.props ? av.equipped.props : null,
        pets: av.equipped && av.equipped.pets ? av.equipped.pets : null,
        backdrops: av.equipped && av.equipped.backdrops ? av.equipped.backdrops : null },
      owned: av.owned ? av.owned.slice() : [] };
    Object.keys(patch).forEach(function(k){
      if (k.indexOf('avatar.equipped.')===0){
        var cat = k.split('.')[2];
        next.equipped[cat] = patch[k];
      } else if (k.indexOf('avatar.')===0) {
        next[k.slice('avatar.'.length)] = patch[k];
      }
    });
    Object.keys(next.equipped).forEach(function(cat){
      var v = next.equipped[cat];
      if (v && next.owned.indexOf(v) < 0) throw new Error('Not owned: ' + v);
    });
    return col('clara').doc('profile').update(patch);
  });
}
function updateAvatarEquipped(cat, itemId){
  return setAvatar({ ['avatar.equipped.' + cat]: (itemId || null) });
}
function takeOffAvatarItem(cat){
  return setAvatar({ ['avatar.equipped.' + cat]: null });
}
function sendBackRewardRequest(requestId){
  var e = roleError(['parent'], 'Only a parent can send back.');
  if (e) return Promise.reject(e);
  var f = famRef();
  return db.runTransaction(function(tx){
    var reqRef = f.collection('rewardRequests').doc(requestId);
    return tx.get(reqRef).then(function(reqDoc){
      if (!reqDoc.exists) throw new Error('Nothing waiting with that id.');
      var req = reqDoc.data();
      if (req.status !== 'waiting') throw new Error('Nothing waiting with that id.');
      tx.update(reqRef, { status: 'sent-back', message: 'Try again, please.', reviewedBy: currentMember.id, reviewedAt: Date.now() });
      return { ok:true };
    });
  });
}
function giftItem(itemId){
  var e = roleError(['parent'], 'Only a parent can gift.');
  if (e) return Promise.reject(e);
  var f = famRef();
  return db.runTransaction(function(tx){
    var claraRef = f.collection('clara').doc('profile');
    return tx.get(claraRef).then(function(cDoc){
      var cur = cDoc.exists ? (cDoc.data() || {}) : {};
      var av = (cur.avatar && typeof cur.avatar === 'object') ? cur.avatar : (liveState.clara && liveState.clara.avatar) || FH.defaultAvatar();
      if (!Array.isArray(av.owned)) av.owned = [];
      if (av.owned.indexOf(itemId) < 0) av.owned.push(itemId);
      tx.set(claraRef, { avatar: av }, { merge: true });
      return { ok:true };
    });
  });
}

/* Parent-only: publish the TV-safe hub snapshot (built by shared/hub-json.js)
   to state/tv. The Roku hub worker reads this doc via public read and serves
   it as /hub.json. Only display-safe fields are in the snapshot. */
/* Parent-only: monster item shop overrides (star prices, hidden items). */
function saveShop(shop){
  var e = roleError(['parent'], 'Only a parent can edit monster item prices.');
  if (e) return Promise.reject(e);
  return col('state').doc('shop').set(clean(normalizeShop(shop)));
}

/* Parent-only: save push notification preferences (state/notifications). */
function saveNotifications(settings){
  var e = roleError(['parent'], 'Only a parent can change notification settings.');
  if (e) return Promise.reject(e);
  return col('state').doc('notifications').set(clean(FH.normalizeNotificationSettings(settings)));
}

/* Parent-only: save custom countdown timers (state/timers).
   Timers are title/icon/targetAt only — stars only, no dollars. */
function saveTimers(timers){
  var e = roleError(['parent'], 'Only a parent can change countdowns.');
  if (e) return Promise.reject(e);
  if (!Array.isArray(timers)) return Promise.reject(new Error('Timers list missing.'));
  return col('state').doc('timers').set(clean({
    timers: FH.normalizeTimers(timers),
    updatedAt: Date.now()
  }));
}

function saveMeals(meals){
  var e = roleError(['parent'], 'Only a parent can change the meal plan.');
  if (e) return Promise.reject(e);
  return col('state').doc('meals').set(clean(FH.normalizeMeals(meals)), { merge: false });
}

function savePantry(pantry){
  var e = roleError(['parent'], 'Only a parent can change the pantry.');
  if (e) return Promise.reject(e);
  return col('state').doc('pantry').set(clean({ items: FH.normalizePantry(pantry), updatedAt: Date.now() }), { merge: false });
}

/* Native background-location service config (parent + kid phones only).
   The refresh token is handed to the Android foreground service and stored
   only in app-private SharedPreferences; it is never written to Firestore. */
function nativeLocationConfig(){
  if (!enabled() || !currentUser || !currentMember) return null;
  if (currentMember.role !== 'parent' && currentMember.role !== 'kid') return null;
  var f = CFG.firebase || {};
  var token = '';
  try {
    token = (currentUser.stsTokenManager && currentUser.stsTokenManager.refreshToken) ||
      currentUser.refreshToken || '';
  } catch (e) {}
  if (!token || !f.apiKey || !f.projectId || !CFG.FAMILY_ID) return null;
  return clean({
    familyId: CFG.FAMILY_ID,
    projectId: f.projectId,
    apiKey: f.apiKey,
    uid: currentUser.uid,
    refreshToken: token,
    name: currentMember.name || 'Family member',
    role: currentMember.role || ''
  });
}

function saveLocation(loc){
  if (!currentUser || !currentMember) return Promise.reject(new Error('Sign in first.'));
  if (currentMember.role !== 'parent' && currentMember.role !== 'kid')
    return Promise.reject(new Error('Only parent and kid phones share location.'));
  var uid = currentUser.uid;
  var payload = {
    uid: uid,
    name: (currentMember.name || loc && loc.name || 'Family member'),
    role: currentMember.role || '',
    lat: Number(loc && loc.lat),
    lon: Number(loc && loc.lon),
    accuracy: Number(loc && loc.accuracy || 0),
    updatedAt: Date.now(),
    sharing: loc && loc.sharing !== false
  };
  if (!isFinite(payload.lat) || !isFinite(payload.lon)) return Promise.reject(new Error('Invalid location.'));
  return col('locations').doc(uid).set(clean(payload), { merge: true });
}

function clearLocation(){
  if (!currentUser) return Promise.reject(new Error('Sign in first.'));
  if (currentMember && currentMember.role !== 'parent' && currentMember.role !== 'kid')
    return Promise.reject(new Error('Only parent and kid phones share location.'));
  return col('locations').doc(currentUser.uid).set(clean({ uid: currentUser.uid, sharing:false, updatedAt: Date.now(), clearedAt: Date.now() }), { merge: true });
}

/* Parent-only: upload a compressed photo to media-worker (Cloudflare KV).
   Returns { ok, url, key }. Used for theme backgrounds + slideshow photos. */
function uploadMedia(blob, kind){
  var e = roleError(['parent'], 'Only a parent can upload photos.');
  if (e) return Promise.reject(e);
  var base = String(CFG.MEDIA_WORKER_URL || '').trim().replace(/\/+$/, '');
  if (!base) return Promise.reject(new Error('Photo uploads are not connected yet. Add MEDIA_WORKER_URL in shared/firebase-config.js.'));
  if (!currentUser) return Promise.reject(new Error('Sign in first.'));
  if (!blob || typeof blob.size !== 'number' || blob.size <= 0) return Promise.reject(new Error('No photo selected.'));
  if (blob.size > 5 * 1024 * 1024) return Promise.reject(new Error('Photo is still too large (5 MB max). Pick a smaller photo.'));
  var type = blob.type || 'image/jpeg';
  return currentUser.getIdToken().then(function(idToken){
    var url = base + '/upload?familyId=' + encodeURIComponent(CFG.FAMILY_ID) +
      '&kind=' + encodeURIComponent(kind || 'photo');
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': type, 'Authorization': 'Bearer ' + idToken },
      body: blob
    });
  }).then(function(res){
    return res.text().then(function(text){
      var data = null;
      try { data = JSON.parse(text); } catch (err) {}
      if (!res.ok || !data || !data.url) {
        throw new Error((data && data.error) || ('Photo upload failed (HTTP ' + res.status + ').'));
      }
      return data;
    });
  });
}

/* Phone (native shell) device token registration for push notifications.
   Roles parent + kid only; TV shells never register. */
function registerDevice(token, platform){
  if (!currentUser || !currentMember) return Promise.reject(new Error('Sign in first.'));
  if (currentMember.role !== 'parent' && currentMember.role !== 'kid')
    return Promise.reject(new Error('Only parent and kid phones receive notifications.'));
  if (!token || typeof token !== 'string') return Promise.reject(new Error('Missing device token.'));
  return col('devices').doc(token).set(clean({
    role: currentMember.role,
    uid: currentUser.uid,
    platform: platform || 'android',
    updatedAt: Date.now()
  }));
}
function removeDevice(token){
  if (!token) return Promise.resolve();
  return col('devices').doc(token).delete().catch(function(){});
}

/* Ask the notifications worker to fan out a push for an event. Never throws:
   notifications are best-effort and must not block the chore/reward flow. */
function notify(event, data){
  var url = CFG.NOTIFY_WORKER_URL;
  if (!url || !currentUser || typeof fetch === 'undefined') return Promise.resolve({ ok:false, skipped:true });
  return currentUser.getIdToken().then(function(idToken){
    return fetch(String(url).replace(/\/+$/, '') + '/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + idToken },
      body: JSON.stringify({ familyId: CFG.FAMILY_ID, event: event, data: data || {} })
    });
  }).then(function(res){ return res.json().catch(function(){ return {}; }); })
    .catch(function(){ return { ok:false }; });
}

function publishTvSnapshot(snapshot){
  var e = roleError(['parent'], 'Only a parent can update the TV hub.');
  if (e) return Promise.reject(e);
  if (!snapshot || typeof snapshot !== 'object') return Promise.reject(new Error('TV snapshot missing.'));
  var json = JSON.stringify(snapshot);
  return col('state').doc('tv').set({ json: json, updatedAt: Date.now(), version: 1 });
}

/* Parent-only: write starter theme/hub/chores/rewards/clara once, if the family
   has no state/theme doc and no chores/rewards yet. Safe if both parents race:
   the transaction only succeeds for the first one. */
function seedFamily(){
  var e = roleError(['parent'], 'Only a parent can load starter data.');
  if (e) return Promise.reject(e);
  var seed = FH.seedState();
  var f = famRef();
  return db.runTransaction(function(tx){
    var themeRef = f.collection('state').doc('theme');
    return tx.get(themeRef).then(function(doc){
      if (doc.exists) throw new Error('Family already has starter data.');
      tx.set(f, { name: seed.familyName }, { merge:true });
      tx.set(themeRef, clean(seed.theme));
      tx.set(f.collection('state').doc('hub'), clean(seed.hub));
      tx.set(f.collection('clara').doc('profile'), clean(seed.clara));
      tx.set(f.collection('state').doc('shop'), clean(seed.shop));
      tx.set(f.collection('state').doc('notifications'), clean(seed.notifications));
      tx.set(f.collection('state').doc('timers'), clean({ timers: seed.timers, updatedAt: Date.now() }));
      seed.chores.forEach(function(c){ tx.set(f.collection('chores').doc(c.id), clean(c)); });
      seed.rewards.forEach(function(r){ tx.set(f.collection('rewards').doc(r.id), clean(r)); });
      return { ok:true };
    });
  });
}

function needsSeed(){
  return !!(currentMember && currentMember.role === 'parent' && liveState &&
    meta.gotTheme && meta.gotChores && meta.gotRewards &&
    !meta.themeExists && liveState.chores.length === 0 && liveState.rewards.length === 0);
}

window.FamilyHubFirebase = {
  enabled: enabled,
  configError: configError,
  errorText: errorText,
  init: init,
  signIn: signIn,
  signOut: signOut,
  user: function(){ return currentUser; },
  member: function(){ return currentMember; },
  role: function(){ return currentMember ? currentMember.role : null; },
  needsSeed: needsSeed,
  seedFamily: seedFamily,
  saveTheme: saveTheme,
  saveHub: saveHub,
  publishTvSnapshot: publishTvSnapshot,
  saveChore: saveChore,
  deleteChore: deleteChore,
  saveReward: saveReward,
  deleteReward: deleteReward,
  createSubmission: createSubmission,
  approveSubmission: approveSubmission,
  sendBackSubmission: sendBackSubmission,
  createRewardRequest: createRewardRequest,
  approveRewardRequest: approveRewardRequest,
  sendBackRewardRequest: sendBackRewardRequest,
  giftItem: giftItem,
  saveShop: saveShop,
  saveNotifications: saveNotifications,
  saveTimers: saveTimers,
  saveLocation: saveLocation,
  clearLocation: clearLocation,
  nativeLocationConfig: nativeLocationConfig,
  uploadMedia: uploadMedia,
  registerDevice: registerDevice,
  removeDevice: removeDevice,
  notify: notify,
  setAvatar: setAvatar,
  updateAvatarEquipped: updateAvatarEquipped,
  takeOffAvatarItem: takeOffAvatarItem,
  setStars: setStars
};
})();
