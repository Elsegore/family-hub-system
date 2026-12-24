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
      clara: { stars: 37, streakDays: 5 },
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
        { id:'chore-free', title:'Chore free card', icon:'🎟️', stars:15, kind:'reward', active:true },
        { id:'santa-hat', title:'Santa hat for your monster', icon:'🎅', stars:5, kind:'avatar', active:true },
        { id:'puppy-pal', title:'Puppy Pal monster buddy', icon:'🐶', stars:30, kind:'avatar', active:true },
        { id:'sparkle-trail', title:'Sparkle trail', icon:'✨', stars:8, kind:'avatar', active:true }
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
            widgets:['calendar','chores','clock','stars','shopping','notes'],
            layout:[
              { widget:'calendar', col:0, row:0, w:5, h:4 },
              { widget:'chores', col:5, row:0, w:5, h:4 },
              { widget:'clock', col:0, row:4, w:3, h:3 },
              { widget:'stars', col:3, row:4, w:2, h:3 },
              { widget:'shopping', col:5, row:4, w:3, h:3 },
              { widget:'notes', col:8, row:4, w:2, h:3 }
            ] },
          { id:'slideshow', name:'Slideshow', type:'slideshow', widgets:['photos'] },
          { id:'night', name:'Night dim', type:'night', widgets:['clock','calendar'] }
        ],
        slideshow: { enabled:true, secondsPerPhoto:8, photos:[] },
        nightDim: { enabled:true, start:'9:00 PM', end:'7:00 AM' },
        shopping: ['Milk','Eggs','Cat litter'],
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
    if (!r || !r.active) return { ok:false, error:'Reward not found.' };
    if (state.clara.stars < r.stars) return { ok:false, error:'Not enough stars yet.', needed:r.stars-state.clara.stars };
    var req = { id:'req-'+Date.now(), rewardId:rewardId, title:r.title, stars:r.stars, kidId:kidId, status:'waiting' };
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
    state.history.unshift({ id:'h-'+Date.now(), text:'Reward: '+req.title+' -'+req.stars+' stars', at:'Just now' });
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

  function themeCssVars(theme) {
    var bg = theme.background || { type:'gradient', value:'linear-gradient(160deg,'+theme.bg+','+theme.bg2+')' };
    var bgValue = bg.type==='image' ? 'url("'+bg.value+'") center/cover no-repeat fixed'
                : bg.type==='color' ? bg.value : bg.value;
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

  /* Demo store: localStorage shared by parent + Clara apps on same origin,
     so theme/chore changes show in both. Firebase replaces this later. */
  var STORE_KEY = 'family-hub-demo-v1';
  function loadState() {
    try {
      var raw = global.localStorage && global.localStorage.getItem(STORE_KEY);
      if (raw) return JSON.parse(raw);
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
    memberById:memberById, isParent:isParent, canApprove:canApprove, canEditTheme:canEditTheme,
    canControlTv:canControlTv, canSubmitChore:canSubmitChore, submitChore:submitChore,
    approveSubmission:approveSubmission, sendBackSubmission:sendBackSubmission,
    requestReward:requestReward, approveRewardRequest:approveRewardRequest, setStars:setStars,
    starValueDollars:starValueDollars, themeCssVars:themeCssVars, applyTheme:applyTheme,
    loadState:loadState, saveState:saveState, resetDemo:resetDemo, onExternalChange:onExternalChange };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.FamilyHub = api;
})(typeof window !== 'undefined' ? window : globalThis);
