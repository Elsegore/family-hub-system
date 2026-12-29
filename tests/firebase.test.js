/* Run: node tests/firebase.test.js
   Exercises shared/firebase.js against an in-memory mock of Firebase Auth +
   Firestore, simulating separate TJ / Mom / Clara / TV browsers. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const core = require('../shared/core.js');
const GRID = require('../shared/grid.js');
const HUBJ = require('../shared/hub-json.js');

const SRC = fs.readFileSync(path.join(__dirname, '../shared/firebase.js'), 'utf8');
const liveConfig = {
  DEMO_MODE: false, FAMILY_ID: 'fam', FAMILY_NAME: 'McVay',
  firebase: { apiKey: 'key', projectId: 'proj', appId: 'app' }
};

function clone(o){ return o == null ? o : JSON.parse(JSON.stringify(o)); }
function wait(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
async function waitFor(fn, label, timeout){
  const end = Date.now() + (timeout || 1500);
  while (Date.now() < end) {
    let ok = false;
    try { ok = !!fn(); } catch (e) {}
    if (ok) return;
    await wait(5);
  }
  throw new Error('Timed out waiting for ' + (label || 'condition'));
}

function makeStore(){
  return {
    data: new Map(),
    listeners: [],
    users: { 'tj@x.com':'uid-tj', 'mom@x.com':'uid-mom', 'clara@x.com':'uid-clara', 'tv@x.com':'uid-tv' },
    passwords: { 'tj@x.com':'pw', 'mom@x.com':'pw', 'clara@x.com':'pw', 'tv@x.com':'pw' }
  };
}

function makeMockFirebase(store){
  let autoId = 0;
  function docSnap(p){
    const exists = store.data.has(p);
    return { id: p.split('/').pop(), exists: exists,
      data: function(){ return exists ? clone(store.data.get(p)) : undefined; } };
  }
  function colSnap(p){
    const prefix = p + '/';
    const docs = [];
    store.data.forEach(function(val, key){
      if (key.indexOf(prefix) === 0 && key.slice(prefix.length).indexOf('/') === -1) docs.push(docSnap(key));
    });
    return { docs: docs, empty: docs.length === 0 };
  }
  function notify(p){
    store.listeners.slice().forEach(function(l){
      if (l.type === 'doc' && l.path === p) l.emitDoc();
      else if (l.type === 'col' && p.indexOf(l.path + '/') === 0 &&
               p.slice(l.path.length + 1).indexOf('/') === -1) l.emitCol();
    });
  }
  function unsub(l){
    return function(){ store.listeners = store.listeners.filter(function(x){ return x !== l; }); };
  }
  function docRef(p){
    return {
      id: p.split('/').pop(), path: p,
      collection: function(n){ return colRef(p + '/' + n); },
      get: function(){ return Promise.resolve(docSnap(p)); },
      set: function(data, opts){
        const prev = store.data.get(p);
        const next = (opts && opts.merge && prev) ? Object.assign({}, prev, clone(data)) : clone(data);
        store.data.set(p, next); notify(p); return Promise.resolve();
      },
      update: function(data){
        const prev = store.data.get(p);
        if (!prev) return Promise.reject(new Error('not-found'));
        store.data.set(p, Object.assign({}, prev, clone(data))); notify(p); return Promise.resolve();
      },
      delete: function(){ store.data.delete(p); notify(p); return Promise.resolve(); },
      onSnapshot: function(cb){
        const l = { type:'doc', path:p, emitDoc:function(){ cb(docSnap(p)); } };
        store.listeners.push(l); setTimeout(l.emitDoc, 0); return unsub(l);
      }
    };
  }
  function colRef(p){
    return {
      path: p,
      doc: function(id){ return docRef(p + '/' + (id || ('auto-' + (++autoId)))); },
      get: function(){ return Promise.resolve(colSnap(p)); },
      onSnapshot: function(cb){
        const l = { type:'col', path:p, emitCol:function(){ cb(colSnap(p)); } };
        store.listeners.push(l); setTimeout(l.emitCol, 0); return unsub(l);
      }
    };
  }
  function runTransaction(fn){
    const ops = [];
    const tx = {
      get: function(ref){ return ref.get(); },
      set: function(ref, data, opts){ ops.push(function(){ return ref.set(data, opts); }); return tx; },
      update: function(ref, data){ ops.push(function(){ return ref.update(data); }); return tx; },
      delete: function(ref){ ops.push(function(){ return ref.delete(); }); return tx; }
    };
    return Promise.resolve().then(function(){ return fn(tx); }).then(function(res){
      return ops.reduce(function(p, op){ return p.then(op); }, Promise.resolve()).then(function(){ return res; });
    });
  }
  const db = { collection: function(n){ return colRef(n); }, runTransaction: runTransaction };
  let authCb = null, current = null;
  const auth = {
    onAuthStateChanged: function(cb){
      authCb = cb; setTimeout(function(){ cb(current); }, 0);
      return function(){ authCb = null; };
    },
    signInWithEmailAndPassword: function(email, pw){
      const uid = store.users[email];
      if (!uid || store.passwords[email] !== pw){
        const err = new Error('bad creds'); err.code = 'auth/invalid-credential';
        return Promise.reject(err);
      }
      current = { uid: uid, email: email, stsTokenManager: { refreshToken: 'rt-' + uid } };
      setTimeout(function(){ if (authCb) authCb(current); }, 0);
      return Promise.resolve({ user: current });
    },
    signOut: function(){
      current = null; setTimeout(function(){ if (authCb) authCb(null); }, 0);
      return Promise.resolve();
    }
  };
  const fb = {
    apps: [],
    initializeApp: function(){ fb.apps.push({}); return {}; },
    auth: function(){ return auth; },
    firestore: function(){ return db; }
  };
  return fb;
}

function makeBrowser(store, config){
  const win = {
    FamilyHub: core,
    FamilyHubGrid: GRID,
    FAMILY_HUB_CONFIG: config || liveConfig,
    firebase: makeMockFirebase(store)
  };
  const document = {
    createElement: function(){ return {}; },
    head: { appendChild: function(s){ setTimeout(function(){ if (s.onload) s.onload(); }, 0); } }
  };
  const sandbox = { window: win, document: document, setTimeout: setTimeout, console: console };
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox);
  return win.FamilyHubFirebase;
}

async function openApp(store, email, label){
  const api = makeBrowser(store);
  const ctx = { api: api, auth: null, state: null, errors: [], member: null };
  await api.init({
    onAuth: function(info){
      ctx.auth = info;
      ctx.member = info.member || null;
    },
    onState: function(s){ ctx.state = s; },
    onError: function(m){ ctx.errors.push(m); }
  });
  if (email) await api.signIn(email, 'pw');
  return ctx;
}

(async function main(){
  // ---- demo mode never enables Firebase ----
  const demoStore = makeStore();
  const demoApi = makeBrowser(demoStore, { DEMO_MODE: true, FAMILY_ID: 'fam', firebase: {} });
  assert.strictEqual(demoApi.enabled(), false);
  assert.strictEqual(demoApi.configError(), '');

  // ---- incomplete live config gives a clear error ----
  const badStore = makeStore();
  const badBrowser = makeBrowser(badStore, {
    DEMO_MODE: false, FAMILY_ID: 'fam',
    firebase: { apiKey: 'PASTE_ME', projectId: 'PASTE_ME', appId: 'PASTE_ME' }
  });
  assert.strictEqual(badBrowser.enabled(), true);
  assert.ok(/apiKey/.test(badBrowser.configError()));

  // ---- shared family store with four member profiles ----
  const store = makeStore();
  store.data.set('families/fam/members/uid-tj', { name:'Dad (TJ)', role:'parent', avatar:'🦁' });
  store.data.set('families/fam/members/uid-mom', { name:'Mom', role:'parent', avatar:'🦉' });
  store.data.set('families/fam/members/uid-clara', { name:'Clara', role:'kid', avatar:'👾' });
  store.data.set('families/fam/members/uid-tv', { name:'Family Hub TV', role:'tv', avatar:'📺' });

  const tj = await openApp(store, 'tj@x.com', 'TJ');
  await waitFor(function(){ return tj.member && tj.member.role === 'parent'; }, 'TJ member');
  await waitFor(function(){ return tj.state && tj.state.members.length === 4; }, 'TJ initial snapshots');
  assert.strictEqual(tj.api.role(), 'parent');
  await waitFor(function(){ return tj.api.needsSeed(); }, 'needsSeed true on empty family');

  // ---- parent seeds starter data once ----
  await tj.api.seedFamily();
  await waitFor(function(){
    return tj.state.chores.length === 5 && tj.state.rewards.length === 5 &&
      tj.state.clara.stars === 37 && tj.state.theme.name === 'Christmas';
  }, 'seed data visible in TJ state');
  assert.strictEqual(tj.state.familyName, 'McVay');
  await assert.rejects(tj.api.seedFamily(), /already has starter data/);
  assert.strictEqual(tj.api.needsSeed(), false);

  // ---- Clara signs in on a separate browser ----
  const clara = await openApp(store, 'clara@x.com', 'Clara');
  await waitFor(function(){
    return clara.state && clara.state.chores.length === 5 && clara.state.rewards.length === 5;
  }, 'Clara gets live family data');
  assert.strictEqual(clara.api.role(), 'kid');
  assert.ok(clara.state.members.some(function(m){ return m.role === 'parent'; }));

  // ---- Clara submits a chore; both parents see it without refresh ----
  const sub = await clara.api.createSubmission({
    id:'sub-test-1', choreId:'dishes', title:'Dishes', maxStars:5, submittedAt:'Just now'
  });
  assert.strictEqual(sub.ok, true);
  await waitFor(function(){
    return clara.state.submissions.some(function(s){ return s.id === 'sub-test-1' && s.status === 'waiting'; });
  }, 'Clara sees waiting submission');
  await waitFor(function(){
    return tj.state.submissions.some(function(s){ return s.id === 'sub-test-1' && s.status === 'waiting'; });
  }, 'TJ sees waiting submission');
  await assert.rejects(clara.api.createSubmission({
    id:'sub-dup', choreId:'dishes', title:'Dishes', maxStars:5
  }), /Already waiting/);
  await assert.rejects(clara.api.approveSubmission('sub-test-1', 5), /Only a parent/);

  // ---- TJ approves; stars + history update everywhere ----
  const approved = await tj.api.approveSubmission('sub-test-1', 4);
  assert.strictEqual(approved.ok, true);
  assert.strictEqual(approved.starsAwarded, 4);
  assert.strictEqual(approved.balance, 41);
  await waitFor(function(){
    return clara.state.clara.stars === 41 &&
      clara.state.submissions.some(function(s){ return s.id === 'sub-test-1' && s.status === 'approved'; });
  }, 'Clara sees approved stars');
  assert.strictEqual(tj.state.clara.stars, 41);
  assert.strictEqual(tj.state.history[0].text, 'Dishes approved +4 stars');
  await assert.rejects(tj.api.approveSubmission('sub-test-1', 5), /Already rated/);

  // ---- Mom signs in on a third browser: both parents have full control ----
  const mom = await openApp(store, 'mom@x.com', 'Mom');
  await waitFor(function(){
    return mom.state && mom.state.chores.length === 5 && mom.state.clara.stars === 41;
  }, 'Mom gets live data');
  assert.strictEqual(mom.api.role(), 'parent');

  // ---- Mom changes theme -> repaints TJ + Clara without refresh ----
  await mom.api.saveTheme(core.THEME_PRESETS.ocean);
  await waitFor(function(){
    return mom.state.theme.name === 'Ocean' && tj.state.theme.name === 'Ocean' && clara.state.theme.name === 'Ocean';
  }, 'theme sync to all apps');
  assert.strictEqual(clara.state.theme.accent, '#0077b6');

  // ---- Mom controls TV hub -> syncs everywhere ----
  const hub = clone(mom.state.hub);
  hub.currentPageId = 'slideshow';
  hub.shopping.push('Bread');
  await mom.api.saveHub(hub);
  await waitFor(function(){
    return tj.state.hub.currentPageId === 'slideshow' && clara.state.hub.shopping.indexOf('Bread') !== -1;
  }, 'hub sync');
  // normalizeHub keeps a 10x7 layout on every page; parents can save overlap + custom grid
  assert.ok(mom.state.hub.pages.every(function(p){ return Array.isArray(p.layout); }));
  assert.strictEqual(mom.state.hub.pages[0].layout.length, 7);
  assert.ok(mom.state.hub.pages[0].layout.some(function(e){ return e.widget === 'clock'; }));
  assert.ok(mom.state.hub.pages[0].layout.some(function(e){ return e.widget === 'countdown'; }));
  const hubGrid = clone(mom.state.hub);
  const mainGrid = hubGrid.pages.find(function(p){ return p.id === 'main'; });
  mainGrid.layout = [
    { widget: 'calendar', col: 0, row: 0, w: 6, h: 5 },
    { widget: 'clock', col: 2, row: 2, w: 4, h: 3 },
    { widget: 'stars', col: 8, row: 5, w: 2, h: 2 }
  ];
  await mom.api.saveHub(hubGrid);
  await waitFor(function(){
    const m = tj.state.hub.pages.find(function(p){ return p.id === 'main'; });
    return m.layout.length === 3 && m.layout[1].widget === 'clock' && m.layout[1].col === 2;
  }, 'custom overlapping grid layout sync');
  const savedMain = tj.state.hub.pages.find(function(p){ return p.id === 'main'; });
  assert.strictEqual(savedMain.widgets.join(','), 'calendar,clock,stars');
  assert.ok(GRID.overlaps(savedMain.layout[0], savedMain.layout[1]), 'overlap preserved');
  // legacy page saved without layout gets packed with clock on main
  const legacyHub = clone(mom.state.hub);
  legacyHub.pages[0] = { id: 'main', name: 'Main hub', type: 'widgets', widgets: ['calendar', 'weather', 'chores'] };
  await mom.api.saveHub(legacyHub);
  await waitFor(function(){
    const m = mom.state.hub.pages[0];
    return Array.isArray(m.layout) && m.layout.length === 4;
  }, 'legacy hub gets default layout');
  assert.strictEqual(mom.state.hub.pages[0].layout.map(function(e){ return e.widget; }).join(','), 'calendar,weather,chores,clock');
  // put the main page with clock/stars back for the TV snapshot test
  hubGrid.currentPageId = 'main';
  await mom.api.saveHub(hubGrid);
  await waitFor(function(){ return mom.state.hub.currentPageId === 'main'; }, 'main page back on TV');
  hubGrid.currentPageId = 'slideshow';
  await mom.api.saveHub(hubGrid);
  await waitFor(function(){
    return tj.state.hub.currentPageId === 'slideshow' && clara.state.hub.currentPageId === 'slideshow';
  }, 'slideshow on TV');

  // ---- parent publishes the TV-safe snapshot for the Roku worker ----
  const waitSub = await clara.api.createSubmission({
    id:'sub-tv-wait', choreId:'shower', title:'Shower', maxStars:3, submittedAt:'Just now'
  });
  assert.strictEqual(waitSub.ok, true);
  await waitFor(function(){
    return mom.state.submissions.some(function(s){ return s.id === 'sub-tv-wait' && s.status === 'waiting'; });
  }, 'Mom sees waiting shower before TV publish');
  const tvSnap = HUBJ.buildHubJson(mom.state, [], { calendarSource: 'worker' });
  await mom.api.publishTvSnapshot(tvSnap);
  const tvDoc = store.data.get('families/fam/state/tv');
  assert.ok(tvDoc && typeof tvDoc.json === 'string' && tvDoc.version === 1 && typeof tvDoc.updatedAt === 'number');
  const tvSnapOut = JSON.parse(tvDoc.json);
  assert.strictEqual(tvSnapOut.currentPageId, 'slideshow');
  assert.strictEqual(tvSnapOut.theme.accent, '0x0077B6FF');
  assert.strictEqual(tvSnapOut.claraStars, 41);
  assert.ok(Array.isArray(tvSnapOut.layout) && tvSnapOut.pages[0].layout.length === 3 &&
    tvSnapOut.pages[0].layout[1].widget === 'clock' && tvSnapOut.pages[0].layout[1].col === 2);
  assert.ok(tvSnapOut.chores.indexOf('Shower (waiting to rate)') !== -1);
  assert.ok(tvSnapOut.chores.indexOf('Dishes') !== -1);
  assert.ok(tvDoc.json.indexOf('$') === -1, 'TV snapshot must not contain dollar values');
  assert.ok(!/starValue|dollar|STAR_VALUE/i.test(tvDoc.json), 'TV snapshot must not contain pricing helpers');
  await assert.rejects(mom.api.publishTvSnapshot(null), /TV snapshot missing/);

  // ---- Clara requests a reward; Mom approves; stars drop everywhere ----
  const req = await clara.api.createRewardRequest({ id:'req-test-1', rewardId:'game-night' });
  assert.strictEqual(req.ok, true);
  await waitFor(function(){
    return tj.state.rewardRequests.some(function(r){ return r.id === 'req-test-1' && r.status === 'waiting'; });
  }, 'TJ sees reward request');
  await assert.rejects(clara.api.createRewardRequest({ id:'req-dup', rewardId:'game-night' }), /Already waiting/);
  await assert.rejects(clara.api.approveRewardRequest('req-test-1'), /Only a parent/);
  const spent = await mom.api.approveRewardRequest('req-test-1');
  assert.strictEqual(spent.ok, true);
  assert.strictEqual(spent.balance, 31);
  await waitFor(function(){
    return clara.state.clara.stars === 31 &&
      clara.state.history[0].text === 'Reward: Family Game Night -10 stars';
  }, 'reward approval sync');

  // ---- parent can edit Clara's star total anytime (syncs + history) ----
  const setStarsRes = await mom.api.setStars(50);
  assert.strictEqual(setStarsRes.ok, true);
  assert.strictEqual(setStarsRes.balance, 50);
  await waitFor(function(){
    return clara.state.clara.stars === 50 && tj.state.clara.stars === 50 &&
      tj.state.history[0].text === 'Stars adjusted +19 (now 50 stars)';
  }, 'star edit sync');
  assert.ok(mom.state.history.some(function(h){ return /Stars adjusted \+19/.test(h.text); }));
  const zeroRes = await tj.api.setStars(0);
  assert.strictEqual(zeroRes.balance, 0);
  await waitFor(function(){ return clara.state.clara.stars === 0; }, 'stars set to 0 sync');
  await tj.api.setStars(31);
  await waitFor(function(){ return clara.state.clara.stars === 31; }, 'stars restored');
  await assert.rejects(mom.api.setStars(-1), /0 or more stars/);
  await assert.rejects(mom.api.setStars('abc'), /0 or more stars/);
  await assert.rejects(clara.api.setStars(999), /Only a parent/);

  // ---- role boundaries ----
  await assert.rejects(clara.api.saveTheme(core.THEME_PRESETS.mint), /Only a parent/);
  await assert.rejects(clara.api.saveHub({}), /Only a parent/);
  await assert.rejects(clara.api.setStars(123), /Only a parent/);
  await assert.rejects(clara.api.saveChore({ id:'x', title:'x' }), /Only a parent/);
  await assert.rejects(clara.api.saveReward({ id:'x', title:'x' }), /Only a parent/);
  await assert.rejects(clara.api.deleteChore('dishes'), /Only a parent/);
  await assert.rejects(clara.api.publishTvSnapshot(tvSnap), /Only a parent/);

  // ---- TV account is read-only ----
  const tv = await openApp(store, 'tv@x.com', 'TV');
  await waitFor(function(){ return tv.state && tv.state.chores.length === 5; }, 'TV reads data');
  assert.strictEqual(tv.api.role(), 'tv');
  await assert.rejects(tv.api.saveTheme(core.THEME_PRESETS.mint), /Only a parent/);
  await assert.rejects(tv.api.saveHub({}), /Only a parent/);
  await assert.rejects(tv.api.setStars(123), /Only a parent/);
  await assert.rejects(tv.api.createSubmission({ id:'s', choreId:'dishes', title:'Dishes', maxStars:5 }), /Only Clara/);
  await assert.rejects(tv.api.approveSubmission('sub-test-1', 5), /Only a parent/);
  await assert.rejects(tv.api.publishTvSnapshot(tvSnap), /Only a parent/);

  // ---- opt-in phone locations: live listener, role limits, native config ----
  const cfgTj = tj.api.nativeLocationConfig();
  assert.ok(cfgTj && cfgTj.familyId === 'fam' && cfgTj.projectId === 'proj' && cfgTj.apiKey === 'key' &&
    cfgTj.uid === 'uid-tj' && cfgTj.role === 'parent' && cfgTj.name === 'Dad (TJ)' && cfgTj.refreshToken === 'rt-uid-tj');
  const cfgClara = clara.api.nativeLocationConfig();
  assert.ok(cfgClara && cfgClara.uid === 'uid-clara' && cfgClara.role === 'kid' && cfgClara.refreshToken === 'rt-uid-clara');
  assert.strictEqual(tv.api.nativeLocationConfig(), null);
  await tj.api.saveLocation({ lat: 41.85, lon: -87.65, accuracy: 12, sharing: true });
  await waitFor(function(){ return tj.state.locations.some(function(l){ return l.uid === 'uid-tj' && l.sharing === true; }); }, 'TJ location in state');
  await waitFor(function(){ return clara.state.locations.some(function(l){ return l.uid === 'uid-tj' && l.lat === 41.85; }); }, 'Clara sees TJ location');
  const locDoc = store.data.get('families/fam/locations/uid-tj');
  assert.strictEqual(locDoc.name, 'Dad (TJ)');
  assert.strictEqual(locDoc.role, 'parent');
  assert.strictEqual(locDoc.sharing, true);
  assert.ok(typeof locDoc.updatedAt === 'number' && locDoc.lat === 41.85 && locDoc.lon === -87.65 && locDoc.accuracy === 12);
  assert.ok(JSON.stringify(locDoc).indexOf('rt-uid-tj') === -1, 'refresh token never written to Firestore');
  await clara.api.saveLocation({ lat: 41.9, lon: -87.6, accuracy: 20 });
  await waitFor(function(){ return tj.state.locations.some(function(l){ return l.uid === 'uid-clara' && l.role === 'kid'; }); }, 'Clara location sync');
  await assert.rejects(tv.api.saveLocation({ lat: 1, lon: 2 }), /Only parent and kid/);
  await assert.rejects(mom.api.saveLocation({ lat: NaN, lon: 1 }), /Invalid location/);
  await clara.api.clearLocation();
  await waitFor(function(){ return tj.state.locations.some(function(l){ return l.uid === 'uid-clara' && l.sharing === false; }); }, 'Clara clear sharing false');

  // ---- parents can edit chores/rewards and hub/theme persisted in store ----
  await mom.api.saveChore({ id:'chore-new', title:'Feed the cat', icon:'⭐', stars:3,
    schedule:'Every day', days:[0,1,2,3,4,5,6], dueTime:'7:00 PM', assignee:'clara', active:true, addedBy:'Mom' });
  await waitFor(function(){
    return clara.state.chores.some(function(c){ return c.id === 'chore-new'; });
  }, 'new chore sync');
  await mom.api.deleteReward('movie');
  await waitFor(function(){
    return !clara.state.rewards.some(function(r){ return r.id === 'movie'; });
  }, 'deleted reward sync');

  // ---- no dollar values stored anywhere in Firestore ----
  const allData = JSON.stringify(Array.from(store.data.values()));
  assert.ok(allData.indexOf('$') === -1, 'no dollar values stored');
  assert.ok(allData.indexOf('starValue') === -1, 'no starValue stored');

  // ---- sign out stops listeners and clears role ----
  await tj.api.signOut();
  await waitFor(function(){ return tj.auth && tj.auth.user === null; }, 'TJ signed out');
  assert.strictEqual(tj.api.role(), null);
  await assert.rejects(tj.api.saveTheme(core.THEME_PRESETS.mint), /Sign in first/);

  console.log('PASS firebase live adapter: auth, seed, chore submit/approve, theme + hub + TV snapshot sync, rewards, roles, TV read-only');
})().catch(function(e){
  console.error('FAIL', e && e.stack || e);
  process.exit(1);
});
