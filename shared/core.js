/* Family Hub shared core: seed data + pure logic + demo store.
   Works in browser (window.FamilyHub) and Node (module.exports) for tests.
   HARD RULE: dollar value of stars is parent-private. Clara/TV code must
   never call starValueDollars() or render its result. */
(function (global) {
  'use strict';
  var STAR_VALUE_CENTS = 25; // parent-private pricing helper only

  var THEME_PRESETS = {
    mint:      { name:'Mint (default)', bg:'#e8f3e4', bg2:'#f7f3e3', card:'#ffffff', ink:'#123524', muted:'#6b7d6f', accent:'#d90429', chip:'#fde8ec', gold:'#ffb703', background:{type:'gradient', value:'linear-gradient(160deg,#e8f3e4,#f7f3e3)', overlay:0} },
    christmas: { name:'Christmas', bg:'#e6f2e4', bg2:'#fdf0ec', card:'#ffffff', ink:'#0e3b24', muted:'#6b7d6f', accent:'#c1121f', chip:'#fde8ec', gold:'#ffb703', background:{type:'gradient', value:'linear-gradient(160deg,#dff0dc,#fdeceb)', overlay:0} },
    ocean:     { name:'Ocean', bg:'#e0f2f7', bg2:'#eef7ee', card:'#ffffff', ink:'#0b3550', muted:'#5f7a8a', accent:'#0077b6', chip:'#e0f0fa', gold:'#ffb703', background:{type:'gradient', value:'linear-gradient(160deg,#d8f0f8,#eef7ee)', overlay:0} },
    sunset:    { name:'Sunset', bg:'#fdeeda', bg2:'#fde8ec', card:'#fffaf2', ink:'#4a2410', muted:'#8a6f5f', accent:'#e36414', chip:'#fdeeda', gold:'#ffb703', background:{type:'gradient', value:'linear-gradient(160deg,#fdeeda,#fbd9e0)', overlay:0} },
    halloween: { name:'Halloween', bg:'#241b33', bg2:'#171221', card:'#322647', ink:'#f5eefc', muted:'#b8a8d4', accent:'#ff8500', chip:'#3d2d57', gold:'#ffb703', background:{type:'gradient', value:'linear-gradient(160deg,#2b2040,#171221)', overlay:0} },
    birthday:  { name:'Birthday', bg:'#fdeef6', bg2:'#e8f3fd', card:'#ffffff', ink:'#3d1454', muted:'#7d6b8a', accent:'#d9046c', chip:'#fde8f3', gold:'#ffb703', background:{type:'gradient', value:'linear-gradient(160deg,#fdeef6,#e3f0fd)', overlay:0} }
  };

  /* Icon choices for the parent create/edit chore + reward popups. */
  var CHORE_ICONS = ['🪥','🧽','🚿','🐱','🧸','🛏️','🧺','🍽️','🧹','🧼','🐶','🐟','📚','🎒','🧦','🪴','🗑️','♻️','🛒','🌱','🚰','🧴','🍎','🏃'];
  var REWARD_ICONS = ['🎁','🎬','🍕','🎮','🎟️','🍦','🍿','🧁','🎢','🏊','🚲','🎨','🛍️','🌟','🍔','🎳','⛺','🎵','📱','🧩','🦄','🎂','🚗','🏕️'];
  var TIMER_ICONS = ['⏳','🎄','🎂','🎉','🏖️','🎓','✈️','📅','⏰','🎃','💝','🏠'];

  /* Monster avatar profile: monster id, color id, equipped items by
     category (hats, clothes, face, props, pets, backdrops), owned item ids.
     Clara can only change monster/color/equipped (and only items she owns). */
  function defaultAvatar() {
    return {
      monster: 'pip',
      color: null,
      equipped: { hats: null, clothes: null, face: null, props: null, pets: null, backdrops: null },
      owned: []
    };
  }
  function cloneAvatar(a) {
    if (!a) return defaultAvatar();
    return {
      monster: a.monster || 'pip',
      color: a.color || null,
      equipped: {
        hats: a.equipped && a.equipped.hats ? a.equipped.hats : null,
        clothes: a.equipped && a.equipped.clothes ? a.equipped.clothes : null,
        face: a.equipped && a.equipped.face ? a.equipped.face : null,
        props: a.equipped && a.equipped.props ? a.equipped.props : null,
        pets: a.equipped && a.equipped.pets ? a.equipped.pets : null,
        backdrops: a.equipped && a.equipped.backdrops ? a.equipped.backdrops : null
      },
      owned: a.owned ? a.owned.slice() : []
    };
  }

  /* ---- Monster Pack v7 catalog access (loaded by the app from catalog.json) ---- */
  function getCatalog(){
    if (typeof global !== 'undefined' && global.MONSTER_CATALOG) return global.MONSTER_CATALOG;
    if (typeof window !== 'undefined' && window.MONSTER_CATALOG) return window.MONSTER_CATALOG;
    return null;
  }

  function catalogToReward(it, starsOverride) {
    return { id: it.id, title: it.name, stars: (starsOverride != null) ? starsOverride : (it.price_stars || 0),
      icon: null, kind: 'avatar', active: true, category: it.category,
      png: it.png, svg: it.svg, fitted: it.fitted || null };
  }
  function findCatalogItem(state, id) {
    var cat = getCatalog();
    if (!cat || !Array.isArray(cat.items)) return null;
    var it = cat.items.find(function(x){ return x.id === id; });
    if (!it) return null;
    var stars = it.price_stars || 0;
    if (state && state.shop && state.shop.priceOverrides && Object.prototype.hasOwnProperty.call(state.shop.priceOverrides, id)) {
      stars = state.shop.priceOverrides[id];
    }
    return catalogToReward(it, stars);
  }

  function getItemList(state, category) {
    var cat = getCatalog();
    if (!cat || !Array.isArray(cat.items)) return [];
    var out = [];
    cat.items.forEach(function(it){
      if (it.category !== category) return;
      if (state && state.shop && state.shop.hidden && state.shop.hidden.indexOf(it.id) >= 0) return;
      var stars = it.price_stars || 0;
      if (state && state.shop && state.shop.priceOverrides && Object.prototype.hasOwnProperty.call(state.shop.priceOverrides, it.id)) {
        stars = state.shop.priceOverrides[it.id];
      }
      out.push(catalogToReward(it, stars));
    });
    return out;
  }

  function isOwned(state, itemId) {
    var av = state && state.clara && state.clara.avatar;
    return !!(av && av.owned && av.owned.indexOf(itemId) >= 0);
  }

  function wearItem(state, category, itemId) {
    if (!isOwned(state, itemId)) return { ok:false, error:'Not owned yet.' };
    if (state.clara.avatar.equipped[category] === itemId) return { ok:true };
    state.clara.avatar.equipped[category] = itemId;
    return { ok:true };
  }

  function takeOffItem(state, category) {
    if (state.clara.avatar.equipped[category] == null) return { ok:true };
    state.clara.avatar.equipped[category] = null;
    return { ok:true };
  }

  function grantItem(state, itemId) {
    if (!isOwned(state, itemId)) state.clara.avatar.owned.push(itemId);
    return { ok:true };
  }

  function sendBackRewardRequest(state, requestId, parentId, message) {
    if (!canApprove(state,parentId)) return { ok:false, error:'Only a parent can send back.' };
    var req = state.rewardRequests.find(function(x){return x.id===requestId;});
    if (!req || req.status!=='waiting') return { ok:false, error:'Nothing waiting with that id.' };
    req.status='sent-back'; req.message=message||'Try again, please.';
    return { ok:true };
  }

  function giftItem(state, itemId, parentId) {
    if (!canApprove(state,parentId)) return { ok:false, error:'Only a parent can gift.' };
    var r = findCatalogItem(state, itemId);
    if (!r) return { ok:false, error:'Item not found.' };
    if (!isOwned(state, itemId)) state.clara.avatar.owned.push(itemId);
    state.history.unshift({ id:'h-'+Date.now(), text:'Gift: '+r.title+' for Clara\'s monster', at:'Just now' });
    return { ok:true };
  }

  function ensureShop(state) {
    if (!state.shop) state.shop = { priceOverrides: {}, hidden: [] };
    if (!state.shop.priceOverrides) state.shop.priceOverrides = {};
    if (!Array.isArray(state.shop.hidden)) state.shop.hidden = [];
    return state.shop;
  }

  /* Parent-only (enforced by caller role): change an item's star price.
     Matching the catalog price clears the override. Stars only — no dollars. */
  function setShopPrice(state, itemId, stars) {
    var n = Number(stars);
    if (!isFinite(n) || n < 1) return { ok:false, error:'Price must be 1 star or more.' };
    n = Math.round(n);
    var cat = getCatalog();
    var base = null;
    if (cat && Array.isArray(cat.items)) {
      var it = cat.items.find(function(x){ return x.id === itemId; });
      if (it) base = it.price_stars;
    }
    var shop = ensureShop(state);
    if (base != null && n === base) delete shop.priceOverrides[itemId];
    else shop.priceOverrides[itemId] = n;
    return { ok:true, price:n };
  }

  /* Parent-only: hide/show an item in Clara's shop. */
  function setShopHidden(state, itemId, hidden) {
    var shop = ensureShop(state);
    var i = shop.hidden.indexOf(itemId);
    if (hidden && i < 0) shop.hidden.push(itemId);
    else if (!hidden && i >= 0) shop.hidden.splice(i, 1);
    return { ok:true };
  }

  /* ---- Push notification preferences (shared theme-style doc in live mode:
     families/{id}/state/notifications). Per event: 'instant' | 'digest' | 'off'.
     Settings are family-wide; the worker enforces quiet hours + digests. ---- */
  var NOTIFY_MODES = ['instant', 'digest', 'off'];
  var NOTIFY_EVENTS = [
    { key:'choreSubmitted',  label:'Chore submitted',       audience:'Parents' },
    { key:'rewardRequested', label:'Reward / item requested', audience:'Parents' },
    { key:'choreApproved',   label:'Chore approved',        audience:'Clara' },
    { key:'choreSentBack',   label:'Chore sent back',       audience:'Clara' },
    { key:'rewardApproved',  label:'Reward / item approved', audience:'Clara' },
    { key:'choreReminder',   label:'Chore due reminder',    audience:'Clara' }
  ];
  function validClock(v, fallback) {
    return (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)) ? v : fallback;
  }
  function defaultNotificationSettings() {
    return {
      enabled: true,
      events: {
        choreSubmitted: 'instant',
        rewardRequested: 'instant',
        choreApproved: 'instant',
        choreSentBack: 'instant',
        rewardApproved: 'instant',
        choreReminder: 'instant'
      },
      quietHours: { enabled: true, start: '20:30', end: '07:00' },
      digestTime: '18:00',
      reminders: { minutesBefore: 30 },
      timezone: ''
    };
  }
  function normalizeNotificationSettings(raw) {
    var out = defaultNotificationSettings();
    if (!raw || typeof raw !== 'object') return out;
    out.enabled = raw.enabled !== false;
    if (raw.events && typeof raw.events === 'object') {
      NOTIFY_EVENTS.forEach(function(ev){
        var m = raw.events[ev.key];
        out.events[ev.key] = NOTIFY_MODES.indexOf(m) >= 0 ? m : out.events[ev.key];
      });
    }
    if (raw.quietHours && typeof raw.quietHours === 'object') {
      out.quietHours.enabled = raw.quietHours.enabled !== false;
      out.quietHours.start = validClock(raw.quietHours.start, out.quietHours.start);
      out.quietHours.end = validClock(raw.quietHours.end, out.quietHours.end);
    }
    out.digestTime = validClock(raw.digestTime, out.digestTime);
    if (raw.reminders && typeof raw.reminders === 'object') {
      var mb = Number(raw.reminders.minutesBefore);
      out.reminders.minutesBefore = (isFinite(mb) && mb >= 0 && mb <= 180) ? Math.round(mb) : out.reminders.minutesBefore;
    }
    if (typeof raw.timezone === 'string' && raw.timezone.length <= 64 && /^[A-Za-z0-9_+\-\/]+$/.test(raw.timezone)) {
      out.timezone = raw.timezone;
    }
    return out;
  }

  /* ---- Countdown timers (Home + TV countdown widget).
     Each timer: { id, title, icon, targetAt } where targetAt is an ISO UTC
     instant. Shared via state/timers in Firestore; stars only, no dollars. ---- */
  function defaultTimers(now) {
    var base = now != null ? new Date(now) : new Date();
    if (isNaN(base.getTime())) base = new Date();
    var y = base.getFullYear();
    var xmas = new Date(y, 11, 25, 0, 0, 0);
    if (xmas.getTime() <= base.getTime()) xmas = new Date(y + 1, 11, 25, 0, 0, 0);
    var ny = new Date(y + 1, 0, 1, 0, 0, 0);
    return [
      { id:'christmas', title:'Christmas', icon:'🎄', targetAt:xmas.toISOString() },
      { id:'new-year', title:'New Year', icon:'🎉', targetAt:ny.toISOString() }
    ];
  }
  function cleanTimerText(v, max) {
    return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max || 60);
  }
  function timerTargetMs(t) {
    if (t == null) return NaN;
    if (typeof t === 'number') return t;
    if (t instanceof Date) return t.getTime();
    var raw = (typeof t === 'object') ? t.targetAt : t;
    if (typeof raw === 'number') return raw;
    return Date.parse(String(raw == null ? '' : raw));
  }
  function normalizeTimers(raw) {
    var out = [], seen = {};
    if (!Array.isArray(raw)) return out;
    raw.forEach(function(t){
      if (!t || typeof t !== 'object' || out.length >= 12) return;
      var ms = timerTargetMs(t);
      if (!isFinite(ms)) return;
      var title = cleanTimerText(t.title, 60);
      if (!title) return;
      var id = String(t.id == null ? '' : t.id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
      if (!id || seen[id]) {
        var n = out.length + 1;
        id = 'timer-' + n;
        while (seen[id]) { n++; id = 'timer-' + n; }
      }
      seen[id] = true;
      var icon = cleanTimerText(t.icon, 8) || '⏳';
      out.push({ id:id, title:title, icon:icon, targetAt:new Date(ms).toISOString() });
    });
    return out;
  }
  function addTimer(state, timer) {
    if (!state) return { ok:false, error:'State missing.' };
    if (!state.timers || !Array.isArray(state.timers)) state.timers = [];
    if (!timer || !cleanTimerText(timer.title, 60)) return { ok:false, error:'Name the countdown first.' };
    var ms = timerTargetMs(timer);
    if (!isFinite(ms)) return { ok:false, error:'Pick a valid date and time.' };
    if (state.timers.length >= 12) return { ok:false, error:'Countdown list is full (12 max).' };
    var id = String(timer.id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
    if (!id || state.timers.some(function(x){ return x.id === id; })) {
      id = 'timer-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
    }
    var norm = normalizeTimers([{ id:id, title:timer.title, icon:timer.icon, targetAt:new Date(ms).toISOString() }]);
    if (!norm.length) return { ok:false, error:'Could not save that countdown.' };
    state.timers.push(norm[0]);
    return { ok:true, timer:norm[0] };
  }
  function updateTimer(state, id, patch) {
    if (!state || !Array.isArray(state.timers)) return { ok:false, error:'Timer not found.' };
    var i = state.timers.findIndex(function(x){ return x.id === id; });
    if (i < 0) return { ok:false, error:'Timer not found.' };
    var merged = Object.assign({}, state.timers[i], patch || {});
    if (!cleanTimerText(merged.title, 60)) return { ok:false, error:'Name the countdown first.' };
    var ms = timerTargetMs(merged);
    if (!isFinite(ms)) return { ok:false, error:'Pick a valid date and time.' };
    var norm = normalizeTimers([{ id:state.timers[i].id, title:merged.title, icon:merged.icon, targetAt:new Date(ms).toISOString() }]);
    if (!norm.length) return { ok:false, error:'Could not save that countdown.' };
    state.timers[i] = norm[0];
    return { ok:true, timer:norm[0] };
  }
  function deleteTimer(state, id) {
    if (!state || !Array.isArray(state.timers)) return { ok:false, error:'Timer not found.' };
    var before = state.timers.length;
    state.timers = state.timers.filter(function(x){ return x.id !== id; });
    return state.timers.length < before ? { ok:true } : { ok:false, error:'Timer not found.' };
  }
  function timerRemaining(targetAt, nowMs) {
    var ms = typeof targetAt === 'number' ? targetAt : Date.parse(String(targetAt || ''));
    var now = nowMs == null ? Date.now()
      : (nowMs instanceof Date ? nowMs.getTime() : Number(nowMs));
    if (!isFinite(ms) || !isFinite(now)) {
      return { past:true, totalMs:0, days:0, hours:0, minutes:0, seconds:0 };
    }
    var diff = ms - now;
    if (diff <= 0) return { past:true, totalMs:0, days:0, hours:0, minutes:0, seconds:0 };
    var totalSec = Math.floor(diff / 1000);
    return {
      past:false, totalMs:diff,
      days:Math.floor(totalSec / 86400),
      hours:Math.floor((totalSec % 86400) / 3600),
      minutes:Math.floor((totalSec % 3600) / 60),
      seconds:totalSec % 60
    };
  }
  function formatTimer(targetAt, nowMs) {
    var r = timerRemaining(targetAt, nowMs);
    if (r.past) return 'Time\'s up!';
    if (r.days > 0) return r.days + 'd ' + r.hours + 'h ' + r.minutes + 'm';
    if (r.hours > 0) return r.hours + 'h ' + r.minutes + 'm';
    if (r.minutes > 0) return r.minutes + 'm ' + r.seconds + 's';
    return r.seconds + 's';
  }

  function formatTargetLabel(targetAt) {
    var ms = timerTargetMs(targetAt);
    if (!isFinite(ms)) return '';
    try {
      return new Date(ms).toLocaleString(undefined, { month:'short', day:'numeric', year:'numeric', hour:'numeric', minute:'2-digit' });
    } catch (e) {
      return new Date(ms).toISOString();
    }
  }

  function cleanText(v, max){ return String(v==null?'':v).replace(/[\s\u0000-\u001f]+/g,' ').trim().slice(0, max||120); }
  function pad2(n){ n = Number(n); return (n < 10 ? '0' : '') + n; }
  function ymdLocal(d){ var x=new Date(d.getFullYear(), d.getMonth(), d.getDate()); return x.getFullYear()+'-'+pad2(x.getMonth()+1)+'-'+pad2(x.getDate()); }
  function addDaysYmd(ymd, n){
    var m=String(ymd||'').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    var d=m?new Date(Number(m[1]), Number(m[2])-1, Number(m[3])):new Date();
    d.setDate(d.getDate()+Number(n||0));
    return ymdLocal(d);
  }
  function mealDays(startYmd, count){
    var out=[]; var total=Math.max(1, Math.min(120, Number(count||60)));
    for(var i=0;i<total;i++) out.push(addDaysYmd(startYmd, i));
    return out;
  }
  function emptyMealDay(){ return { breakfast:'', lunch:'', dinner:'', snack:'', note:'' }; }
  function normalizeMealDay(v){
    var src = v && typeof v==='object' ? v : {};
    return {
      breakfast: cleanText(src.breakfast, 120),
      lunch: cleanText(src.lunch, 120),
      dinner: cleanText(src.dinner, 120),
      snack: cleanText(src.snack, 120),
      note: cleanText(src.note, 160)
    };
  }
  function normalizeMeals(v){
    var src = v && typeof v==='object' ? v : {};
    var daysSrc = (src.days && typeof src.days==='object') ? src.days : src;
    var out = { days:{} };
    Object.keys(daysSrc||{}).forEach(function(k){
      if(!/^(\d{4})-(\d{2})-(\d{2})$/.test(k)) return;
      var day = normalizeMealDay(daysSrc[k]);
      if(day.breakfast||day.lunch||day.dinner||day.snack||day.note) out.days[k]=day;
    });
    return out;
  }
  function setMealDay(state, ymd, patch){
    if(!state) return {ok:false,error:'No state.'};
    if(!/^(\d{4})-(\d{2})-(\d{2})$/.test(String(ymd||''))) return {ok:false,error:'Invalid day.'};
    var meals = normalizeMeals(state.meals);
    var cur = meals.days[ymd] || emptyMealDay();
    var next = normalizeMealDay(Object.assign({}, cur, patch||{}));
    if(next.breakfast||next.lunch||next.dinner||next.snack||next.note) meals.days[ymd]=next;
    else delete meals.days[ymd];
    state.meals = meals;
    return {ok:true, day: meals.days[ymd] || emptyMealDay()};
  }

  function normalizePantry(v){
    var list = Array.isArray(v) ? v : (v && Array.isArray(v.items) ? v.items : []);
    var out=[];
    var seen={};
    list.forEach(function(item){
      if(!item || typeof item!=='object') return;
      var name = cleanText(item.name, 80);
      if(!name) return;
      var id = String(item.id || ('pantry-' + Math.random().toString(36).slice(2,10))).replace(/[^A-Za-z0-9_-]/g,'').slice(0,60);
      if(!id || seen[id]) id = 'pantry-' + Math.random().toString(36).slice(2,10);
      seen[id]=true;
      var qty = cleanText(item.qty, 40);
      var expiresOn = String(item.expiresOn || '').slice(0,10);
      if(!/^(\d{4})-(\d{2})-(\d{2})$/.test(expiresOn)) expiresOn='';
      out.push({ id:id, name:name, qty:qty, expiresOn:expiresOn, category: cleanText(item.category, 40), note: cleanText(item.note, 120) });
    });
    return out.slice(0,300);
  }
  function addPantryItem(state, item, nowMs){
    if(!state) return {ok:false,error:'No state.'};
    var pantry = normalizePantry(state.pantry);
    var name = cleanText(item && item.name, 80);
    if(!name) return {ok:false,error:'Name the pantry item.'};
    var expiresOn = String(item && item.expiresOn || '').slice(0,10);
    if(expiresOn && !/^(\d{4})-(\d{2})-(\d{2})$/.test(expiresOn)) return {ok:false,error:'Use a valid expiration date.'};
    var id = 'pantry-' + (nowMs || Date.now()).toString(36) + '-' + Math.random().toString(36).slice(2,7);
    pantry.push({ id:id, name:name, qty: cleanText(item&&item.qty,40), expiresOn:expiresOn, category: cleanText(item&&item.category,40), note: cleanText(item&&item.note,120) });
    state.pantry = normalizePantry(pantry);
    return {ok:true, id:id};
  }
  function updatePantryItem(state, id, patch){
    if(!state) return {ok:false,error:'No state.'};
    var pantry = normalizePantry(state.pantry);
    var idx = pantry.findIndex(function(p){ return p.id===id; });
    if(idx<0) return {ok:false,error:'Item not found.'};
    var next = Object.assign({}, pantry[idx], patch||{});
    next.name = cleanText(next.name,80);
    if(!next.name) return {ok:false,error:'Name the pantry item.'};
    next.qty = cleanText(next.qty,40);
    next.category = cleanText(next.category,40);
    next.note = cleanText(next.note,120);
    next.expiresOn = String(next.expiresOn||'').slice(0,10);
    if(next.expiresOn && !/^(\d{4})-(\d{2})-(\d{2})$/.test(next.expiresOn)) return {ok:false,error:'Use a valid expiration date.'};
    pantry[idx]=next;
    state.pantry = normalizePantry(pantry);
    return {ok:true};
  }
  function deletePantryItem(state, id){
    if(!state) return {ok:false,error:'No state.'};
    var pantry = normalizePantry(state.pantry);
    var before = pantry.length;
    pantry = pantry.filter(function(p){ return p.id!==id; });
    state.pantry = pantry;
    return pantry.length<before ? {ok:true} : {ok:false,error:'Item not found.'};
  }
  function pantryStatus(expiresOn, todayYmd){
    if(!expiresOn || !/^(\d{4})-(\d{2})-(\d{2})$/.test(expiresOn)) return 'none';
    var t = todayYmd || ymdLocal(new Date());
    if(expiresOn < t) return 'expired';
    // within 3 days
    var d0 = new Date(Number(t.slice(0,4)), Number(t.slice(5,7))-1, Number(t.slice(8,10)));
    var d1 = new Date(Number(expiresOn.slice(0,4)), Number(expiresOn.slice(5,7))-1, Number(expiresOn.slice(8,10)));
    var diff = Math.round((d1-d0)/86400000);
    if(diff <= 3) return 'soon';
    return 'ok';
  }

  function seedState() {
    return {
      version: 1,
      familyName: 'McVay',
      members: [
        { id:'parent-tj',   name:'Dad (TJ)', role:'parent', avatar:'🦁' },
        { id:'parent-mom',  name:'Mom',      role:'parent', avatar:'🦉' },
        { id:'clara',       name:'Clara',    role:'kid',    avatar:'👾' },
        { id:'tv-hub',      name:'Family Hub TV', role:'tv', avatar:'📺' }
      ],
      clara: { stars: 37, streakDays: 5, avatar: defaultAvatar() },
      shop: { priceOverrides: {}, hidden: [] },
      notifications: defaultNotificationSettings(),
      timers: defaultTimers(),
    meals: { days: {} },
    pantry: [],
      chores: [
        { id:'brush-teeth', title:'Brush teeth before bed', icon:'🪥', stars:3, schedule:'Every day', days:[0,1,2,3,4,5,6], dueTime:'8:45 PM', assignee:'clara', active:true, addedBy:'Dad' },
        { id:'dishes', title:'Dishes', icon:'🧽', stars:5, schedule:'Every day', days:[0,1,2,3,4,5,6], dueTime:'7:00 PM', assignee:'clara', active:true, addedBy:'Dad' },
        { id:'shower', title:'Shower', icon:'🚿', stars:3, schedule:'Sun · Tue · Thu', days:[0,2,4], dueTime:'8:00 PM', assignee:'clara', active:true, addedBy:'Dad' },
        { id:'clean-litter', title:'Clean Litter', icon:'🐱', stars:3, schedule:'Every day', days:[0,1,2,3,4,5,6], dueTime:'6:00 PM', assignee:'clara', active:true, addedBy:'Dad' },
        { id:'clean-room', title:'Clean your room', icon:'🧸', stars:5, schedule:'Saturday', days:[6], dueTime:'12:00 PM', assignee:'clara', active:true, addedBy:'Mom' }
      ],
      submissions: [
        { id:'sub-demo-1', choreId:'clean-litter', title:'Clean Litter', kidId:'clara', status:'waiting', submittedAt:'Today 6:31 PM', maxStars:3 }
      ],
      rewards: [
        { id:'gift-early', title:'Open one gift Christmas early', icon:'🎁', stars:25, kind:'reward', active:true },
        { id:'movie', title:'Movie theater trip', icon:'🎬', stars:40, kind:'reward', active:true },
        { id:'pizza', title:'Pizza night', icon:'🍕', stars:20, kind:'reward', active:true },
        { id:'game-night', title:'Family Game Night', icon:'🎮', stars:10, kind:'reward', active:true },
        { id:'chore-free', title:'Chore free card', icon:'🎟️', stars:15, kind:'reward', active:true }
      ],
      rewardRequests: [],
      history: [
        { id:'h1', text:'Clean your room approved +5 stars', at:'Yesterday' },
        { id:'h2', text:'Dishes approved +5 stars', at:'Yesterday' }
      ],
      theme: JSON.parse(JSON.stringify(THEME_PRESETS.christmas)),
      hub: {
        currentPageId: 'main',
        pages: [
          { id:'main', name:'Main hub', type:'widgets',
            widgets:['calendar','chores','clock','stars','notes','countdown','shopping'],
            layout:[
              { widget:'calendar', col:0, row:0, w:4, h:4 },
              { widget:'chores', col:4, row:0, w:4, h:4 },
              { widget:'clock', col:8, row:0, w:2, h:2 },
              { widget:'stars', col:8, row:2, w:2, h:2 },
              { widget:'notes', col:0, row:4, w:2, h:3 },
              { widget:'countdown', col:2, row:4, w:3, h:3 },
              { widget:'shopping', col:5, row:4, w:5, h:3 }
            ] },
          { id:'slideshow', name:'Slideshow', type:'slideshow', widgets:['photos'] },
          { id:'night', name:'Night dim', type:'night', widgets:['clock','calendar'] }
        ],
        slideshow: { enabled:true, secondsPerPhoto:8, photos:[] },
        nightDim: { enabled:true, start:'9:00 PM', end:'7:00 AM' },
        shopping: ['Milk','Eggs','Cat litter'],
        todo: ['Take out trash','Homework','Pack backpack'],
        weather: { label: 'Fort Worth, TX', lat: 32.7555, lon: -97.3308, units: 'fahrenheit' },
        notes: 'Back to school Jan 4'
      },
      calendarDemo: [
        { title:'Christmas Day', when:'Fri Dec 25', allDay:true },
        { title:'GLBHC Pharmacy pickup', when:'Tomorrow', allDay:false },
        { title:'Back to school', when:'Mon Jan 4', allDay:true }
      ]
    };
  }

  function memberById(state, id) { return state.members.find(function(m){return m.id===id;}) || null; }
  function isParent(state, id) { var m = memberById(state,id); return !!m && m.role==='parent'; }
  function canApprove(state, id) { return isParent(state,id); }       // BOTH parents can
  function canEditTheme(state, id) { return isParent(state,id); }     // BOTH parents can
  function canControlTv(state, id) { return isParent(state,id); }
  function canSubmitChore(state, id) { var m=memberById(state,id); return !!m && m.role==='kid'; }

  function submitChore(state, choreId, kidId, when) {
    if (!canSubmitChore(state,kidId)) return { ok:false, error:'Only Clara can submit chores.' };
    var chore = state.chores.find(function(c){return c.id===choreId;});
    if (!chore || !chore.active) return { ok:false, error:'Chore not found or turned off.' };
    var already = state.submissions.some(function(s){return s.choreId===choreId && s.status==='waiting';});
    if (already) return { ok:false, error:'Already waiting for a parent to rate.' };
    var sub = { id:'sub-'+Date.now(), choreId:choreId, title:chore.title, kidId:kidId,
                status:'waiting', submittedAt:when||'Just now', maxStars:chore.stars };
    state.submissions.push(sub);
    return { ok:true, submission:sub };
  }

  function approveSubmission(state, submissionId, starsAwarded, parentId) {
    if (!canApprove(state,parentId)) return { ok:false, error:'Only a parent can approve.' };
    var sub = state.submissions.find(function(s){return s.id===submissionId;});
    if (!sub || sub.status!=='waiting') return { ok:false, error:'Nothing waiting with that id.' };
    var stars = Math.max(0, Math.min(sub.maxStars, Math.round(starsAwarded)));
    sub.status='approved'; sub.starsAwarded=stars; sub.approvedBy=parentId;
    state.clara.stars += stars;
    state.history.unshift({ id:'h-'+Date.now(), text:sub.title+' approved +'+stars+' stars', at:'Just now' });
    return { ok:true, starsAwarded:stars, balance:state.clara.stars };
  }

  function sendBackSubmission(state, submissionId, parentId, message) {
    if (!canApprove(state,parentId)) return { ok:false, error:'Only a parent can send back.' };
    var sub = state.submissions.find(function(s){return s.id===submissionId;});
    if (!sub || sub.status!=='waiting') return { ok:false, error:'Nothing waiting with that id.' };
    sub.status='sent-back'; sub.message=message||'Try again, please.';
    return { ok:true };
  }

  function requestReward(state, rewardId, kidId) {
    var r = state.rewards.find(function(x){return x.id===rewardId;});
    if (!r && typeof MONSTER_CATALOG !== 'undefined' && MONSTER_CATALOG) r = findCatalogItem(state, rewardId);
    if (!r || r.active === false) return { ok:false, error:'Reward not found.' };
    if (findCatalogItem(state, rewardId) && isOwned(state, rewardId)) return { ok:false, error:'You already own that item.' };
    if (state.clara.stars < r.stars) return { ok:false, error:'Not enough stars yet.', needed:r.stars-state.clara.stars };
    var req = { id:'req-'+Date.now(), rewardId:rewardId, title:r.title, stars:r.stars, kidId:kidId, status:'waiting',
      itemId: (findCatalogItem(state, rewardId) ? rewardId : null) };
    state.rewardRequests.push(req);
    return { ok:true, request:req };
  }

  function approveRewardRequest(state, requestId, parentId) {
    if (!canApprove(state,parentId)) return { ok:false, error:'Only a parent can approve rewards.' };
    var req = state.rewardRequests.find(function(x){return x.id===requestId;});
    if (!req || req.status!=='waiting') return { ok:false, error:'Nothing waiting with that id.' };
    if (state.clara.stars < req.stars) return { ok:false, error:'Not enough stars.' };
    state.clara.stars -= req.stars;
    req.status='approved'; req.approvedBy=parentId;
    var r = findCatalogItem(state, req.rewardId);
    if (r || req.itemId) {
      grantItem(state, req.itemId || req.rewardId);
      state.history.unshift({ id:'h-'+Date.now(), text:'Reward: '+req.title+' -'+req.stars+' stars', at:'Just now' });
    } else {
      state.history.unshift({ id:'h-'+Date.now(), text:'Reward: '+req.title+' -'+req.stars+' stars', at:'Just now' });
    }
    return { ok:true, balance:state.clara.stars };
  }

  /* Parents can set Clara's star balance to any whole number anytime
     (fix a mistake, give bonus stars). Logged to history. */
  function setStars(state, total, parentId) {
    if (!canApprove(state,parentId)) return { ok:false, error:'Only a parent can change stars.' };
    var n = Number(total);
    if (total === '' || total == null || !isFinite(n) || n < 0) return { ok:false, error:'Enter 0 or more stars.' };
    n = Math.min(1000000, Math.round(n));
    var prev = state.clara.stars;
    state.clara.stars = n;
    if (n !== prev) {
      var diff = n - prev;
      state.history.unshift({ id:'h-'+Date.now(), text:'Stars adjusted ' + (diff > 0 ? '+' : '') + diff + ' (now ' + n + ' stars)', at:'Just now' });
    }
    return { ok:true, balance:n, delta:n - prev };
  }

  /* PARENT-PRIVATE ONLY. Never render this in Clara app or on TV. */
  function starValueDollars(stars) { return (stars * STAR_VALUE_CENTS / 100).toFixed(2); }

  /* CSS background value for a theme background / live preview.
     Handles gradient, solid color and image (url("...") center/cover no-repeat)
     and layers the white overlay. Pass { includeOverlay:false } for the app
     root variable, since body::before paints the overlay separately. */
  function cssUrlValue(v) {
    return String(v == null ? '' : v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, '');
  }
  function backgroundCss(background, opts) {
    opts = opts || {};
    var bg = (background && typeof background === 'object') ? background
      : { type:'gradient', value:'linear-gradient(160deg,#e8f3e4,#f7f3e3)', overlay:0 };
    var type = bg.type === 'image' || bg.type === 'color' ? bg.type : 'gradient';
    var val = String(bg.value == null ? '' : bg.value).trim();
    if (!val) {
      type = 'gradient';
      val = 'linear-gradient(160deg,#e8f3e4,#f7f3e3)';
    }
    var base;
    if (type === 'image') base = 'url("' + cssUrlValue(val) + '") center/cover no-repeat' + (opts.fixed ? ' fixed' : '');
    else if (type === 'color') base = val;
    else base = val;
    var ov = Number(bg.overlay);
    if (!isFinite(ov)) ov = 0;
    ov = Math.max(0, Math.min(0.8, ov));
    if (opts.includeOverlay === false || ov <= 0) return base;
    return 'linear-gradient(rgba(255,255,255,' + ov + '),rgba(255,255,255,' + ov + ')) center/cover no-repeat, ' + base;
  }
  function themeCssVars(theme) {
    var bg = theme.background || { type:'gradient', value:'linear-gradient(160deg,'+theme.bg+','+theme.bg2+')' };
    var bgValue = backgroundCss(bg, { includeOverlay:false, fixed: bg.type === 'image' });
    return {
      '--bg':theme.bg, '--bg2':theme.bg2, '--card':theme.card, '--ink':theme.ink,
      '--muted':theme.muted, '--accent':theme.accent, '--chip':theme.chip,
      '--gold':theme.gold, '--app-background':bgValue,
      '--bg-overlay': String(bg.overlay||0)
    };
  }
  function applyTheme(theme, rootEl) {
    var vars = themeCssVars(theme);
    if (rootEl && rootEl.style) Object.keys(vars).forEach(function(k){ rootEl.style.setProperty(k, vars[k]); });
    return vars;
  }

  /* ---- TV page order/delete helpers (protect Main; never allow empty pages). ---- */
  function syncHubCurrent(hub) {
    if (!hub || !Array.isArray(hub.pages) || !hub.pages.length) return hub;
    var cur = hub.pages.find(function(p){ return p.id === hub.currentPageId; }) || hub.pages[0];
    hub.currentPageId = cur.id;
    hub.currentPage = cur.name || '';
    hub.widgets = Array.isArray(cur.widgets) ? cur.widgets.slice() : [];
    hub.layout = Array.isArray(cur.layout) ? cur.layout.map(function(e){
      return { widget:e.widget, col:e.col, row:e.row, w:e.w, h:e.h };
    }) : [];
    return hub;
  }
  function moveHubPage(hub, pageId, dir) {
    if (!hub || !Array.isArray(hub.pages)) return { ok:false, error:'No TV pages.' };
    var id = String(pageId || '');
    if (id === 'main') return { ok:false, error:'Main hub stays first.' };
    var idx = hub.pages.findIndex(function(p){ return p.id === id; });
    if (idx < 0) return { ok:false, error:'Page not found.' };
    var delta = dir < 0 ? -1 : 1;
    var to = idx + delta;
    var minIdx = hub.pages[0] && hub.pages[0].id === 'main' ? 1 : 0;
    if (to < minIdx || to >= hub.pages.length || to === idx) return { ok:false, error:'Already at the edge.' };
    var tmp = hub.pages[to];
    hub.pages[to] = hub.pages[idx];
    hub.pages[idx] = tmp;
    return { ok:true, index:to };
  }
  function deleteHubPage(hub, pageId) {
    if (!hub || !Array.isArray(hub.pages)) return { ok:false, error:'No TV pages.' };
    var id = String(pageId || '');
    if (id === 'main') return { ok:false, error:'Main hub cannot be deleted.' };
    if (hub.pages.length <= 1) return { ok:false, error:'At least one TV page is required.' };
    var idx = hub.pages.findIndex(function(p){ return p.id === id; });
    if (idx < 0) return { ok:false, error:'Page not found.' };
    hub.pages.splice(idx, 1);
    if (hub.currentPageId === id) {
      var next = hub.pages.find(function(p){ return p.id === 'main'; }) || hub.pages[0];
      hub.currentPageId = next.id;
    }
    syncHubCurrent(hub);
    return { ok:true, currentPageId:hub.currentPageId };
  }

  /* Demo store: localStorage shared by parent + Clara apps on same origin,
     so theme/chore changes show in both. Firebase replaces this later. */
  var STORE_KEY = 'family-hub-demo-v1';
  function loadState() {
    try {
      var raw = global.localStorage && global.localStorage.getItem(STORE_KEY);
      if (raw) {
        var s = JSON.parse(raw);
        if (!s.clara) s.clara = { stars:0, streakDays:0 };
        if (!s.clara.avatar) s.clara.avatar = defaultAvatar();
        if (!s.notifications) s.notifications = defaultNotificationSettings();
        if (!s.shop) s.shop = { priceOverrides: {}, hidden: [] };
        if (!Array.isArray(s.timers)) s.timers = defaultTimers();
        else s.timers = normalizeTimers(s.timers);
        s.meals = normalizeMeals(s.meals);
        s.pantry = normalizePantry(s.pantry);
        if (!s.hub || typeof s.hub !== 'object') s.hub = seedState().hub;
        if (!s.hub.weather || typeof s.hub.weather !== 'object') s.hub.weather = { label:'Fort Worth, TX', lat:32.7555, lon:-97.3308, units:'fahrenheit' };
        if (!Array.isArray(s.hub.shopping)) s.hub.shopping = [];
        if (!Array.isArray(s.hub.todo)) s.hub.todo = [];
        return s;
      }
    } catch (e) {}
    return seedState();
  }
  function saveState(state) {
    try { if (global.localStorage) global.localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch(e){}
    return state;
  }
  function resetDemo() {
    try { if (global.localStorage) global.localStorage.removeItem(STORE_KEY); } catch(e){}
    return seedState();
  }
  function onExternalChange(cb) {
    if (global.addEventListener) global.addEventListener('storage', function(e){
      if (e.key===STORE_KEY) cb(loadState());
    });
  }

  function suggestPresetKey(now) {
    var m = (now || new Date()).getMonth();
    if (m === 11) return 'christmas';
    if (m === 9) return 'halloween';
    return null;
  }

  var api = { STAR_VALUE_CENTS:STAR_VALUE_CENTS, THEME_PRESETS:THEME_PRESETS, seedState:seedState,
    suggestPresetKey:suggestPresetKey,
    CHORE_ICONS:CHORE_ICONS, REWARD_ICONS:REWARD_ICONS, TIMER_ICONS:TIMER_ICONS,
    defaultTimers:defaultTimers, normalizeTimers:normalizeTimers, addTimer:addTimer,
    updateTimer:updateTimer, deleteTimer:deleteTimer, timerRemaining:timerRemaining, formatTimer:formatTimer, formatTargetLabel:formatTargetLabel,
    ymdLocal:ymdLocal, addDaysYmd:addDaysYmd, mealDays:mealDays, emptyMealDay:emptyMealDay, normalizeMealDay:normalizeMealDay, normalizeMeals:normalizeMeals, setMealDay:setMealDay,
    normalizePantry:normalizePantry, addPantryItem:addPantryItem, updatePantryItem:updatePantryItem, deletePantryItem:deletePantryItem, pantryStatus:pantryStatus,
    memberById:memberById, isParent:isParent, canApprove:canApprove, canEditTheme:canEditTheme,
    canControlTv:canControlTv, canSubmitChore:canSubmitChore, submitChore:submitChore,
    approveSubmission:approveSubmission, sendBackSubmission:sendBackSubmission,
    requestReward:requestReward, approveRewardRequest:approveRewardRequest,
    sendBackRewardRequest:sendBackRewardRequest,
    defaultAvatar:defaultAvatar, cloneAvatar:cloneAvatar,
    NOTIFY_MODES:NOTIFY_MODES, NOTIFY_EVENTS:NOTIFY_EVENTS,
    defaultNotificationSettings:defaultNotificationSettings,
    normalizeNotificationSettings:normalizeNotificationSettings,
    getItemList:getItemList, findCatalogItem:findCatalogItem, isOwned:isOwned,
    wearItem:wearItem, takeOffItem:takeOffItem, grantItem:grantItem,
    giftItem:giftItem, setShopPrice:setShopPrice, setShopHidden:setShopHidden,
    setStars:setStars,
    backgroundCss:backgroundCss, syncHubCurrent:syncHubCurrent,
    moveHubPage:moveHubPage, deleteHubPage:deleteHubPage,
    starValueDollars:starValueDollars, themeCssVars:themeCssVars, applyTheme:applyTheme,
    loadState:loadState, saveState:saveState, resetDemo:resetDemo, onExternalChange:onExternalChange };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.FamilyHub = api;
})(typeof window !== 'undefined' ? window : globalThis);
