/* Parent app: BOTH parents (TJ + wife) have full control.
   Dollar value of stars appears ONLY here, as a private pricing helper.
   Demo mode: localStorage (shared/core.js). Live mode: shared/firebase.js. */
(function(){
'use strict';
var FH = window.FamilyHub;
var FB = window.FamilyHubFirebase || null;
var live = !!(FB && FB.enabled());
var state = live ? null : FH.loadState();
var me = live ? null : 'parent-tj';            // demo: switch parent in Family tab; live: auth uid
var tab = 'home';
var childTab = 'home';           // where Back from child details returns
var chosenStars = {};            // submissionId -> stars picked
var liveStage = live ? 'loading' : 'demo'; // loading|signin|connecting|ready|denied|nomember|error
var liveUser = null, liveMember = null, liveError = '', seedTried = false;
var TABS = [['home','🏠','Home'],['chores','🧹','Chores'],
  ['rewards','🎁','Rewards'],['tv','📺','TV'],['family','👨‍👩‍👧','Family'],['meals','🍽️','Meals']];
var app = document.getElementById('app'), nav = document.getElementById('nav');
var CAL = window.FamilyHubCalendar || null;
var HUBJ = window.FamilyHubJson || null;
var calState = CAL ? CAL.initialState() : { status:'disabled', events:[], fetchedAt:'', error:'', timezone:'', windowDays:30 };
var calClient = CAL ? CAL.createClient({ onChange: function(st){
  calState = st;
  if (tab === 'calendar' && (liveStage === 'demo' || liveStage === 'ready')) render();
}}) : null;
var tvTimer = null, tvLastJson = '';
var tvSelected = null, tvEditPage = null;
var locShareTimer = null;
var locSharing = false, locBusy = false, locStatus = 'off', locMsg = '', locPermission = 'unknown';
var locBg = { supported:false, running:false, foregroundPermission:false, backgroundPermission:false, notificationPermission:false, lastUpdate:0, lastError:'', userStopped:false, pendingClear:false };
var locBgRunning = false, locBgBusy = false;
var calendarView = 'month'; // month | week | planner
var calendarCursor = new Date();
var timerTick = null;
var modal = null; // { kind, id? }

function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){
  return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function save(){ if(!live) FH.saveState(state); render(); }
function toast(msg){ var t=document.getElementById('toast');
  t.innerHTML='<div class="toast">'+esc(msg)+'</div>';
  setTimeout(function(){t.innerHTML='';},2600); }
function liveFail(e){ toast(FB && FB.errorText ? FB.errorText(e) : ((e && e.message) || String(e))); }
function myName(){
  var m = state && FH.memberById(state, me);
  return (m && m.name) || (liveMember && liveMember.name) || 'Parent';
}
function waiting(){ return state.submissions.filter(function(s){return s.status==='waiting';}); }
function waitingRewards(){ return state.rewardRequests.filter(function(r){return r.status==='waiting';}); }
function isParent(){ return !live || !!(liveMember && liveMember.role === 'parent'); }

/* Live mode: publish the TV-safe hub snapshot to Firestore state/tv so the
   Roku hub worker (/hub.json) shows theme/page/chore/stars/timer changes
   within a minute. Debounced and de-duplicated; never includes dollar values. */
function publishTv(){
  if (!live || !HUBJ || !FB || !FB.publishTvSnapshot) return;
  if (tvTimer) clearTimeout(tvTimer);
  tvTimer = setTimeout(function(){
    tvTimer = null;
    if (!state || liveStage !== 'ready') return;
    try {
      var snap = HUBJ.buildHubJson(state, [], { calendarSource: 'worker' });
      delete snap.generatedAt; // worker stamps its own generatedAt
      var json = JSON.stringify(snap);
      if (json === tvLastJson) return;
      tvLastJson = json;
      FB.publishTvSnapshot(snap).catch(function(){ tvLastJson = ''; });
    } catch (e) {}
  }, 800);
}

function stopTimerTick(){
  if (timerTick) { clearInterval(timerTick); timerTick = null; }
}
function ensureTimerTick(){
  if (tab !== 'home' || !state || (live && liveStage !== 'ready')) { stopTimerTick(); return; }
  if (timerTick) return;
  timerTick = setInterval(function(){
    if (tab !== 'home' || !state) { stopTimerTick(); return; }
    app.querySelectorAll('[data-timer-remain]').forEach(function(el){
      var id = el.getAttribute('data-timer-remain');
      var t = (state.timers || []).find(function(x){ return x.id === id; });
      if (t) el.textContent = FH.formatTimer(t.targetAt, Date.now());
    });
  }, 1000);
}

function render(){
  if (live && liveStage !== 'ready') { renderLiveGate(); stopTimerTick(); return; }
  FH.applyTheme(state.theme, document.documentElement);
  nav.innerHTML = TABS.map(function(t){
    return '<button data-tab="'+t[0]+'" class="'+(tab===t[0]?'active':'')+'"><span class="ic">'+t[1]+'</span>'+t[2]+'</button>';
  }).join('');
  nav.querySelectorAll('button').forEach(function(b){ b.onclick=function(){
    tab=b.dataset.tab; render();
    if (tab==='calendar' && calClient && calState.status!=='disabled' && calClient.isStale(60000)) calClient.refresh();
  }; });
  try {
    ({home:viewHome,chores:viewChores,calendar:viewCalendar,rewards:viewRewards,tv:viewTv,family:viewFamily,child:viewChild,meals:viewMeals,pantry:viewPantry,shopping:viewShopping,todo:viewTodo})[tab]();
  } catch(e) {
    console.error('view error', e);
    app.innerHTML = '<h1>Something went wrong</h1><div class="card"><div class="title">This page hit an error</div><div class="meta">'+esc((e&&e.message)||String(e))+'</div><button class="btn btn-soft" id="err-home">Go home</button></div>';
    var eh=document.getElementById('err-home'); if(eh) eh.onclick=function(){ tab='home'; render(); };
  }
  ensureTimerTick();
  renderModal();
}

function renderLiveGate(){
  nav.innerHTML = '';
  FH.applyTheme(FH.THEME_PRESETS.mint, document.documentElement);
  if (liveStage === 'loading' || liveStage === 'connecting'){
    app.innerHTML = '<p class="sub">Family Hub - Parent</p><h1>Connecting...</h1>'+
      '<div class="card"><div class="title">Syncing with your family</div><div class="meta">'+
      (liveStage==='connecting'&&liveUser ? 'Signed in as '+esc(liveUser.email||'')+'. ' : '')+
      'Loading chores, stars and theme...</div></div>';
    return;
  }
  if (liveStage === 'signin'){
    app.innerHTML = '<p class="sub">Family Hub - Parent</p><h1>Sign in</h1>'+
      '<p class="sub">For TJ and Mom. Both parent accounts have full control.</p>'+
      '<div class="card"><label>Email</label><input id="li-email" type="email" autocomplete="username" placeholder="parent@example.com">'+
      '<label>Password</label><input id="li-pass" type="password" autocomplete="current-password" placeholder="Password">'+
      '<button class="btn btn-accent" id="li-go" style="width:100%">Sign in</button>'+
      '<div id="li-err" class="meta" style="color:var(--accent);font-weight:700"></div></div>'+
      '<div class="card"><div class="meta">Live mode is on. Use the email/password you created in Firebase Authentication. '+
      'Each account needs a parent member doc in Firestore (see README step 2).</div></div>';
    var go=function(){
      var em=document.getElementById('li-email').value.trim();
      var pw=document.getElementById('li-pass').value;
      var err=document.getElementById('li-err');
      if(!em||!pw){ err.textContent='Enter your email and password.'; return; }
      err.textContent='Signing in...';
      FB.signIn(em,pw).catch(function(e){ err.textContent=e.message||String(e); });
    };
    document.getElementById('li-go').onclick=go;
    document.getElementById('li-pass').onkeydown=function(e){ if(e.key==='Enter') go(); };
    return;
  }
  if (liveStage === 'nomember'){
    app.innerHTML = '<p class="sub">Family Hub - Parent</p><h1>Account not linked</h1>'+
      '<div class="card"><div class="title">'+esc((liveUser&&liveUser.email)||'This account')+'</div>'+
      '<div class="meta">Signed in, but no member profile was found for this account. In Firestore create '+
      '<b>families/&lt;FAMILY_ID&gt;/members/&lt;your auth UID&gt;</b> with fields name, role: "parent", avatar. '+
      'Then sign out and back in.</div>'+
      '<button class="btn btn-soft" id="gate-out" style="margin-top:12px">Sign out</button></div>';
    document.getElementById('gate-out').onclick=function(){ FB.signOut().catch(liveFail); };
    return;
  }
  if (liveStage === 'denied'){
    app.innerHTML = '<p class="sub">Family Hub - Parent</p><h1>Parent account needed</h1>'+
      '<div class="card"><div class="title">'+esc((liveMember&&liveMember.name)||(liveUser&&liveUser.email)||'This account')+'</div>'+
      '<div class="meta">This account\'s role is "'+esc((liveMember&&liveMember.role)||'unknown')+'". The Parent app is only for parent accounts. '+
      (liveMember&&liveMember.role==='kid'?'Clara should use the Clara app.':'')+'</div>'+
      '<button class="btn btn-soft" id="gate-out" style="margin-top:12px">Sign out</button></div>';
    document.getElementById('gate-out').onclick=function(){ FB.signOut().catch(liveFail); };
    return;
  }
  app.innerHTML = '<p class="sub">Family Hub - Parent</p><h1>Can\'t connect</h1>'+
    '<div class="card"><div class="title">Firebase setup needed</div><div class="meta">'+esc(liveError)+'</div>'+
    '<button class="btn btn-soft" id="gate-reload" style="margin-top:12px">Try again</button>'+
    (liveUser ? ' <button class="btn btn-soft" id="gate-out" style="margin-top:12px">Sign out</button>' : '')+'</div>';
  document.getElementById('gate-reload').onclick=function(){ location.reload(); };
  if (liveUser) document.getElementById('gate-out').onclick=function(){ FB.signOut().catch(liveFail); };
}

var notifyStarted = false;
function startNotify(){
  if(!live || !window.FamilyHubNotify) return;
  window.FamilyHubNotify.start({
    onTap: function(t){
      var ok = ['home','chores','calendar','rewards','tv','family','child','meals','pantry','shopping','todo'];
      tab = ok.indexOf(t) >= 0 ? t : 'home';
      if (tab === 'child') childTab = 'home';
      render();
    },
    register: function(token, platform){
      return (FB && FB.registerDevice) ? FB.registerDevice(token, platform) : null;
    },
    onStatus: function(st){ applyNotifyStatusDom(st); }
  });
}
function applyNotifyStatusDom(st){
  if(!st) return;
  var N = window.FamilyHubNotify;
  var el = document.getElementById('nt-status');
  if(el && N && N.statusText) el.textContent = N.statusText(st);
  var perm = document.getElementById('nt-perm');
  var strong = perm ? perm.querySelector('strong') : null;
  if(strong) strong.textContent = st.permission==='granted' ? 'Granted' : (st.permission==='denied' ? 'Blocked' : 'Not granted yet');
  var allow = document.getElementById('nt-allow');
  if(allow) allow.style.display = (st.native && st.permission!=='granted') ? '' : 'none';
}
function refreshNotifyStatusDom(){
  var N = window.FamilyHubNotify;
  if(!N || !N.refresh) return;
  N.refresh().then(function(st){ applyNotifyStatusDom(st); });
}
function notify(event, data){
  if(!live || !FB || !FB.notify) return;
  FB.notify(event, data).catch(function(){});
}
function startLive(){
  liveStage = 'loading';
  render();
  FB.init({
    onAuth: function(info){
      liveUser = info.user || null;
      liveMember = info.member || null;
      if (!info.user){ liveStage='signin'; liveError=''; render(); return; }
      if (!info.member){
        liveError = info.error || '';
        liveStage = (info.error === 'no-member') ? 'nomember' : 'error';
        render(); return;
      }
      if (info.member.role !== 'parent'){ liveStage='denied'; render(); return; }
      me = info.member.id;
      liveStage = 'connecting';
      render();
    },
    onState: function(s){
      state = s;
      if (liveStage === 'connecting' || liveStage === 'loading') liveStage='ready';
      if (liveStage === 'ready' && !seedTried && FB.needsSeed()){
        seedTried = true;
        FB.seedFamily().then(function(){ toast('Starter chores, rewards and theme loaded'); })
          .catch(function(e){
            var m=(e&&e.message)||'';
            if (m.indexOf('already has starter data')===-1) liveFail(e);
          });
      }
      publishTv();
      if(liveStage==='ready' && !notifyStarted){ notifyStarted=true; startNotify(); restoreLocationSharing(); }
      render();
    },
    onError: function(msg){
      if (liveStage === 'connecting' || liveStage === 'loading'){ liveError=msg; liveStage='error'; render(); }
      else toast(msg);
    }
  }).catch(function(e){
    liveError = FB.errorText ? FB.errorText(e) : ((e && e.message) || String(e));
    liveStage = 'error';
    render();
  });
}

function signOutNow(){
  if(locSharing || locBgRunning) stopLocationSharing();
  seedTried = false; chosenStars = {}; tab = 'home'; tvLastJson = '';
  tvSelected = null; tvEditPage = null; modal = null;
  if (tvTimer) { clearTimeout(tvTimer); tvTimer = null; }
  FB.signOut().then(function(){ liveStage='signin'; state=null; render(); }).catch(liveFail);
}

function approvalCard(s){
  var picked = chosenStars[s.id]!=null ? chosenStars[s.id] : s.maxStars;
  var btns=''; for(var i=1;i<=s.maxStars;i++)
    btns+='<button data-stars="'+i+'" class="'+(picked===i?'sel':'')+'">⭐ '+i+'</button>';
  return '<div class="card"><div class="row"><div class="chip">⭐</div><div class="grow">'+
    '<div class="title">'+esc(s.title)+'</div><div class="meta">Clara finished - '+esc(s.submittedAt)+
    ' - up to '+s.maxStars+' stars</div></div></div>'+
    '<div class="meta">Fewer stars if she whined or rushed it.</div>'+
    '<div class="starbtns" data-sub="'+s.id+'">'+btns+'</div>'+
    '<div class="row"><button class="btn btn-accent grow" data-approve="'+s.id+'">Approve +'+picked+' stars</button>'+
    '<button class="btn btn-soft" data-sendback="'+s.id+'">Send back</button></div></div>';
}
function wireApprovals(){
  app.querySelectorAll('.starbtns').forEach(function(box){
    box.querySelectorAll('button').forEach(function(b){ b.onclick=function(){
      chosenStars[box.dataset.sub]=Number(b.dataset.stars); render(); }; }); });
  app.querySelectorAll('[data-approve]').forEach(function(b){ b.onclick=function(){
    var id=b.dataset.approve;
    var s=waiting().find(function(x){return x.id===id;});
    if(!s){ toast('Nothing waiting with that id.'); return; }
    var stars=chosenStars[id]!=null?chosenStars[id]:s.maxStars;
    if(live){
      FB.approveSubmission(id,stars).then(function(r){
        delete chosenStars[id];
        toast('Approved! Clara has '+r.balance+' stars');
        notify('choreApproved',{ submissionId:id, choreId:s.choreId, title:s.title, stars:stars });
      }).catch(liveFail);
      return;
    }
    var r=FH.approveSubmission(state,id,stars,me);
    toast(r.ok?('Approved! Clara has '+r.balance+' stars'):r.error); save(); }; });
  app.querySelectorAll('[data-sendback]').forEach(function(b){ b.onclick=function(){
    var id=b.dataset.sendback;
    var sub=waiting().find(function(x){return x.id===id;});
    if(live){
      FB.sendBackSubmission(id,'Try again, please.').then(function(){
        toast('Sent back to Clara');
        notify('choreSentBack',{ submissionId:id, title:(sub&&sub.title)||'Chore', message:'Try again, please.' });
      }).catch(liveFail);
      return;
    }
    var r=FH.sendBackSubmission(state,id,me,'Try again, please.');
    toast(r.ok?'Sent back to Clara':r.error); save(); }; });
}

function timerCard(t){
  return '<div class="card timer-card"><div class="row">'+
    '<div class="timer-ico">'+esc(t.icon||'⏳')+'</div>'+
    '<div class="grow"><div class="title">'+esc(t.title)+'</div>'+
    '<div class="num" style="font-weight:800;color:var(--accent)" data-timer-remain="'+esc(t.id)+'">'+esc(FH.formatTimer(t.targetAt, Date.now()))+'</div>'+
    '<div class="meta">'+esc(FH.formatTargetLabel(t.targetAt))+'</div></div>'+
    (isParent()?'<button class="btn btn-soft btn-sm" data-timer-edit="'+esc(t.id)+'">Edit</button>':'')+
    '</div></div>';
}
function openTimerModal(id){
  modal = { kind:'timer', id:id||null };
  renderModal();
}
function saveTimersList(next, msg){
  next = FH.normalizeTimers(next);
  if(live){
    FB.saveTimers(next).then(function(){ if(msg) toast(msg); }).catch(liveFail);
    return;
  }
  state.timers = next;
  if(msg) toast(msg);
  save();
}
function openShoppingModal(){ modal = { kind:'shopping' }; renderModal(); }

function viewHome(){
  var w=waiting(), wr=waitingRewards();
  var today=state.chores.filter(function(c){return c.active;});
  var timers = FH.normalizeTimers(state.timers || []);
  app.innerHTML =
   '<p class="sub">Good morning</p><h1>'+esc(state.familyName)+' ✨</h1>'+
   '<p class="sub">Signed in as '+esc(myName())+(live?' - live sync':' - demo mode')+'</p>'+
   '<div class="card" id="home-clara" style="cursor:pointer"><div class="row"><div class="chip">👧</div><div class="grow">'+
   '<div class="title">Clara</div><div class="meta">⭐ '+state.clara.stars+' stars - tap for star details</div></div>'+
   '<span class="pill">Open</span></div></div>'+
   '<div class="statgrid">'+
   '<div class="stat"><div class="num">'+w.length+'</div><div class="lbl">⭐ To rate</div></div>'+
   '<div class="stat"><div class="num">'+wr.length+'</div><div class="lbl">🎁 Requests</div></div>'+
   '<div class="stat"><div class="num">'+state.clara.stars+'</div><div class="lbl">⭐ Clara stars</div></div></div>'+
   '<div class="row" style="margin-top:14px;flex-wrap:wrap">'+
   '<button class="btn btn-soft btn-sm" id="home-calendar">📅 Calendar</button>'+
   '<button class="btn btn-soft btn-sm" id="home-meals">🍽️ Meal planner</button>'+
   '<button class="btn btn-soft btn-sm" id="home-pantry">🥫 Pantry</button>'+
   '<button class="btn btn-soft btn-sm" id="home-shopping">🛒 Shopping</button>'+
   '</div>'+
   '<h2>Countdowns</h2>'+
   (timers.length ? timers.map(timerCard).join('') : '<div class="card"><div class="meta">No countdowns yet. Add one for birthdays, trips, school events, or holidays.</div></div>')+
   (isParent()?'<button class="btn btn-soft" id="timer-add">+ Add countdown</button>':'')+
   (w.length?'<h2>Waiting to rate</h2>'+w.map(approvalCard).join(''):'')+
   '<h2>Today\'s chores</h2><div class="card"><div class="title">👧 Clara</div>'+
   today.map(function(c){
     var pend=w.some(function(s){return s.choreId===c.id;});
     return '<div class="row" style="margin-top:12px"><div class="chip">'+esc(c.icon||'🧹')+'</div><div class="grow">'+
       '<div class="title">'+esc(c.title)+'</div><div class="meta">⭐ '+c.stars+' - by '+esc(c.dueTime)+
       (pend?' - <span class="waiting">waiting to rate</span>':'')+'</div></div></div>';
   }).join('')+'</div>'+
   '<h2>Pending rewards</h2><div class="card">'+(wr.length?wr.map(function(r){
     return '<div class="row" style="margin:8px 0"><div class="grow"><div class="title">'+esc(r.title)+'</div>'+
     '<div class="meta">⭐ '+r.stars+' stars</div></div>'+
     '<button class="btn btn-accent btn-sm" data-reward-ok="'+esc(r.id)+'">Approve</button>'+
     '<button class="btn btn-soft btn-sm" data-reward-back="'+esc(r.id)+'">Send back</button></div>';
   }).join(''):'<div class="meta">No reward requests waiting right now.</div>')+'</div>'+
   '<div class="card" style="background:#123524;color:#eaffea"><div class="row"><div class="grow">'+
   '<div class="title">📺 Family Hub TV</div><div class="meta" style="color:#bfe3c8">Showing: '+
   esc((state.hub.pages.find(function(p){return p.id===state.hub.currentPageId;})||{}).name||'Main hub')+
   '</div></div><button class="btn btn-gold btn-sm" id="go-tv">Control</button></div></div>';
  wireApprovals();
  app.querySelectorAll('[data-reward-ok]').forEach(function(b){ b.onclick=function(){
    var id=b.dataset.rewardOk;
    var rq=state.rewardRequests.find(function(x){return x.id===id;});
    if(live){
      FB.approveRewardRequest(id).then(function(){
        toast('Reward approved!');
        notify('rewardApproved',{ requestId:id, title:(rq&&rq.title)||'Reward', stars:(rq&&rq.stars)||0, item:!!(rq&&rq.itemId) });
      }).catch(liveFail);
      return;
    }
    var r=FH.approveRewardRequest(state,id,me);
    toast(r.ok?'Reward approved!':r.error); save(); }; });
  app.querySelectorAll('[data-reward-back]').forEach(function(b){ b.onclick=function(){
    var id=b.dataset.rewardBack;
    if(live){ FB.sendBackRewardRequest(id).then(function(){ toast('Sent back to Clara'); }).catch(liveFail); return; }
    var r=FH.sendBackRewardRequest(state,id,me);
    toast(r.ok?'Sent back to Clara':r.error); save(); }; });
  document.getElementById('home-clara').onclick=function(){ childTab='home'; tab='child'; render(); };
  document.getElementById('go-tv').onclick=function(){tab='tv';render();};
  document.getElementById('home-calendar').onclick=function(){
    try {
      modal=null; tab='calendar'; render();
      try { window.scrollTo(0,0); } catch(e2) {}
      if (calClient && calState.status!=='disabled' && calClient.isStale(60000)) calClient.refresh();
    } catch(e) {
      toast('Calendar error: ' + ((e && e.message) || e));
      console.error(e);
    }
  };
  document.getElementById('home-meals').onclick=function(){ tab='meals'; render(); window.scrollTo(0,0); };
  document.getElementById('home-pantry').onclick=function(){ tab='pantry'; render(); window.scrollTo(0,0); };
  document.getElementById('home-shopping').onclick=function(){ tab='shopping'; render(); window.scrollTo(0,0); };
  var ta=document.getElementById('timer-add'); if(ta) ta.onclick=function(){ openTimerModal(null); };
  app.querySelectorAll('[data-timer-edit]').forEach(function(b){ b.onclick=function(){ openTimerModal(b.dataset.timerEdit); }; });
}

function viewChild(){
  var clara = state.clara || { stars:0, streakDays:0 };
  app.innerHTML = '<button class="back-link" id="child-back">← Back</button>'+
    '<h1>Clara</h1><p class="sub">Star balance, history, and parent controls.</p>'+
    '<div class="card"><div class="title">👧 Clara: ⭐ '+clara.stars+' stars</div>'+
    '<div class="meta">'+(clara.streakDays||0)+'-day streak</div></div>'+
    '<h2>Edit star amount</h2><div class="card"><label>Clara\'s stars right now</label>'+
    '<input id="stars-set" type="number" min="0" max="1000000" step="1" value="'+clara.stars+'">'+
    '<div class="chips">'+
    '<button class="btn btn-soft btn-sm" data-star-adj="-5">-5</button>'+
    '<button class="btn btn-soft btn-sm" data-star-adj="-1">-1</button>'+
    '<button class="btn btn-soft btn-sm" data-star-adj="1">+1</button>'+
    '<button class="btn btn-soft btn-sm" data-star-adj="5">+5</button>'+
    '<button class="btn btn-soft btn-sm" data-star-adj="10">+10</button></div>'+
    '<button class="btn btn-accent" id="stars-save">Save star amount</button>'+
    '<div class="meta" style="margin-top:8px">Parents can fix the balance or add bonus stars anytime. Saves in history and updates Clara\'s app and the TV stars card.</div></div>'+
    '<div class="private-note">Parent-only: at your private rate that is about $'+
    FH.starValueDollars(clara.stars)+' of rewards. Clara and the TV never see dollar values.</div>'+
    '<h2>History</h2>'+(state.history||[]).map(function(h){
      return '<div class="card"><div class="title">'+esc(h.text)+'</div><div class="meta">'+esc(h.at)+'</div></div>';
    }).join('');
  document.getElementById('child-back').onclick=function(){ tab = childTab || 'home'; render(); };
  function saveStars(val){
    if (val === '' || !isFinite(Number(val)) || Number(val) < 0){ toast('Enter 0 or more stars'); return; }
    var n = Math.min(1000000, Math.round(Number(val)));
    if (live){
      FB.setStars(n).then(function(r){ toast('Clara has '+r.balance+' stars'); }).catch(liveFail);
      return;
    }
    var r = FH.setStars(state, n, me);
    if (!r.ok){ toast(r.error); return; }
    toast('Clara has '+r.balance+' stars');
    save();
  }
  document.getElementById('stars-save').onclick=function(){
    saveStars(document.getElementById('stars-set').value);
  };
  app.querySelectorAll('[data-star-adj]').forEach(function(b){ b.onclick=function(){
    var cur = Number(document.getElementById('stars-set').value) || 0;
    var next = Math.max(0, cur + Number(b.dataset.starAdj));
    document.getElementById('stars-set').value = next;
    saveStars(next);
  }; });
}

function iconPickerHtml(icons, selected, id){
  return '<div class="icon-pick" id="'+esc(id)+'">'+icons.map(function(ic){
    return '<button type="button" data-icon="'+esc(ic)+'" class="'+(ic===selected?'sel':'')+'">'+esc(ic)+'</button>';
  }).join('')+'</div>';
}
function wireIconPicker(id, onPick){
  var box=document.getElementById(id); if(!box) return;
  box.querySelectorAll('button[data-icon]').forEach(function(b){ b.onclick=function(){
    box.querySelectorAll('button[data-icon]').forEach(function(x){ x.classList.toggle('sel', x===b); });
    onPick(b.getAttribute('data-icon'));
  }; });
}

function viewChores(){
  app.innerHTML='<h1>Chores</h1><p class="sub">'+state.chores.filter(function(c){return c.active;}).length+
   ' chores in rotation - Clara</p>'+
   (isParent()?'<button class="btn btn-accent" id="chore-new">+ New chore</button>':'')+
   state.chores.map(function(c){
     return '<div class="card"><div class="row"><div class="chip">'+esc(c.icon||'🧹')+'</div><div class="grow">'+
     '<div class="title">'+esc(c.title)+'</div><div class="meta">'+esc(c.schedule||'')+' - ⭐ '+c.stars+
     ' - by '+esc(c.dueTime||'')+' - added by '+esc(c.addedBy||'')+(c.active===false?' - OFF':'')+'</div></div></div>'+
     (isParent()?'<div class="chips"><button class="btn btn-soft btn-sm" data-chore-edit="'+esc(c.id)+'">Edit</button>'+
     '<button class="btn btn-soft btn-sm" data-toggle="'+esc(c.id)+'">'+(c.active===false?'Turn on':'Turn off')+'</button>'+
     '<button class="btn btn-soft btn-sm" data-del="'+esc(c.id)+'">Delete</button></div>':'')+
     '</div>';
   }).join('');
  var nb=document.getElementById('chore-new'); if(nb) nb.onclick=function(){ modal={kind:'chore',id:null}; renderModal(); };
  app.querySelectorAll('[data-chore-edit]').forEach(function(b){ b.onclick=function(){ modal={kind:'chore',id:b.dataset.choreEdit}; renderModal(); }; });
  app.querySelectorAll('[data-toggle]').forEach(function(b){ b.onclick=function(){
    var c=state.chores.find(function(x){return x.id===b.dataset.toggle;}); if(!c)return;
    if(live){ FB.saveChore(Object.assign({},c,{active:c.active===false})).catch(liveFail); return; }
    c.active = c.active===false; save(); }; });
  app.querySelectorAll('[data-del]').forEach(function(b){ b.onclick=function(){
    if(!confirm('Delete this chore?')) return;
    if(live){ FB.deleteChore(b.dataset.del).catch(liveFail); return; }
    state.chores=state.chores.filter(function(x){return x.id!==b.dataset.del;}); save(); }; });
}

function viewRewards(){
  function rewardCard(r){
    return '<div class="card"><div class="row"><div class="chip">'+esc(r.icon||'🎁')+'</div><div class="grow">'+
    '<div class="title">'+esc(r.title)+'</div><div class="meta">⭐ '+r.stars+' stars - parent value $'+
    FH.starValueDollars(r.stars)+'</div></div></div>'+
    (isParent()?'<div class="chips"><button class="btn btn-soft btn-sm" data-reward-edit="'+esc(r.id)+'">Edit</button>'+
    '<button class="btn btn-soft btn-sm" data-rdel="'+esc(r.id)+'">Delete</button></div>':'')+'</div>';
  }
  app.innerHTML='<h1>Rewards</h1><p class="sub">What stars can be traded for. Dollar values are parent-only pricing help.</p>'+
   (isParent()?'<button class="btn btn-accent" id="reward-new">+ New reward</button>':'')+
   '<h2>Rewards</h2>'+state.rewards.filter(function(r){return r.kind==='reward';}).map(rewardCard).join('')+
   '<h2>Avatars - monster items</h2><p class="sub">Star prices for Clara\'s monster shop. Dollar values are parent-only pricing help. Hidden items disappear from her shop.</p>'+
   (function(){
     if(!window.MONSTER_CATALOG) return '<div class="card"><div class="meta">Loading monster catalog...</div></div>';
     var out='';
     ['hats','clothes','face','props','pets','backdrops'].forEach(function(cat){
       window.MONSTER_CATALOG.items.filter(function(x){return x.category===cat;}).forEach(function(raw){
         var it=FH.findCatalogItem(state, raw.id) || raw || {};
         var hidden=((state.shop&&state.shop.hidden)||[]).indexOf(raw.id)>=0;
         out+='<div class="card"><div class="row">'+
           (it.png?'<div class="chip"><img src="'+esc(monsterBase()+it.png)+'" style="width:32px;height:32px" alt=""></div>':'')+
           '<div class="grow"><div class="title">'+esc(it.title)+(hidden?' <span class="pill">Hidden</span>':'')+'</div>'+
           '<div class="meta">⭐ '+it.stars+' stars - parent $'+FH.starValueDollars(it.stars)+'</div></div>'+
           '<button class="btn btn-soft btn-sm" data-gift="'+esc(it.id)+'">Gift</button></div>'+
           '<div class="row" style="margin-top:8px"><input type="number" min="1" value="'+it.stars+'" data-price-in="'+esc(it.id)+'" style="width:88px">'+
           '<button class="btn btn-soft btn-sm" data-price-save="'+esc(it.id)+'">Save ⭐ price</button>'+
           '<button class="btn btn-soft btn-sm" data-hide="'+esc(it.id)+'" data-hidden="'+(hidden?'1':'0')+'">'+(hidden?'Show':'Hide')+'</button></div></div>';
       });
     });
     return out;
   })();
  var nr=document.getElementById('reward-new'); if(nr) nr.onclick=function(){ modal={kind:'reward',id:null}; renderModal(); };
  app.querySelectorAll('[data-reward-edit]').forEach(function(b){ b.onclick=function(){ modal={kind:'reward',id:b.dataset.rewardEdit}; renderModal(); }; });
  app.querySelectorAll('[data-rdel]').forEach(function(b){ b.onclick=function(){
    if(!confirm('Delete this reward?')) return;
    if(live){ FB.deleteReward(b.dataset.rdel).catch(liveFail); return; }
    state.rewards=state.rewards.filter(function(x){return x.id!==b.dataset.rdel;}); save(); }; });
  app.querySelectorAll('[data-gift]').forEach(function(b){ b.onclick=function(){
    if(live){ FB.giftItem(b.dataset.gift).catch(liveFail); return; }
    var r=FH.giftItem(state,b.dataset.gift,me);
    toast(r.ok?'Gifted '+b.dataset.gift:'Gift failed'); save(); }; });
  function updateShop(mutator, msg){
    if(live){
      var shop=JSON.parse(JSON.stringify(state.shop||{priceOverrides:{},hidden:[]}));
      var r=mutator({ shop: shop });
      if(r && !r.ok){ toast(r.error); return; }
      FB.saveShop(shop).then(function(){ if(msg) toast(msg); }).catch(liveFail);
      return;
    }
    var res=mutator(state);
    if(res && !res.ok){ toast(res.error); return; }
    if(msg) toast(msg);
    save();
  }
  app.querySelectorAll('[data-price-save]').forEach(function(b){ b.onclick=function(){
    var id=b.dataset.priceSave;
    var inp=app.querySelector('[data-price-in="'+id+'"]');
    var val=inp?Number(inp.value):NaN;
    updateShop(function(st){ return FH.setShopPrice(st,id,val); }, 'Price saved'); }; });
  app.querySelectorAll('[data-hide]').forEach(function(b){ b.onclick=function(){
    var id=b.dataset.hide, hide=b.dataset.hidden!=='1';
    updateShop(function(st){ return FH.setShopHidden(st,id,hide); }, hide?'Hidden from Clara':'Shown in shop'); }; });
}

function calEventCard(e){
  var meta=[e.when]; if(e.location) meta.push(e.location);
  return '<div class="card"><div class="row"><div class="chip">'+(e.allDay?'📅':'⏰')+'</div><div class="grow">'+
    '<div class="title">'+esc(e.title)+'</div><div class="meta">'+esc(meta.join(' - '))+'</div></div>'+
    (e.recurring?'<span class="pill">Repeats</span>':'')+'</div></div>';
}
function calEventsHtml(events){
  if(!CAL) return '';
  return CAL.groupByDay(events).map(function(g){
    return '<div class="cal-day">'+esc(g.label)+'</div>'+g.events.map(calEventCard).join('');
  }).join('');
}
function ensureCalRange(){
  if(!calClient || !CAL || calState.status==='disabled') return;
  var range = null, days = 30;
  if(calendarView==='month'){
    range = CAL.monthRange(calendarCursor.getFullYear(), calendarCursor.getMonth());
    days = 45;
  } else if(calendarView==='week'){
    range = CAL.weekRange(calendarCursor);
    days = 14;
  } else {
    var from = new Date(); var to = CAL.addDays(from, 13);
    range = { from: CAL.dayKey(from), to: CAL.dayKey(to) };
    days = 14;
  }
  calClient.refresh({ days: days, from: range.from, to: range.to, force: true });
}
function viewCalendar(){
  var head='<h1>Calendar</h1><p class="sub">Read-only from Google Calendar (via your calendar worker). '+
    'Add events in Google Calendar - they show here and on the TV.</p>';
  if(!CAL || calState.status==='disabled'){
    app.innerHTML=head+
      '<div class="card"><div class="title">Calendar worker not connected yet</div><div class="meta">Deploy calendar-worker/ '+
      'and set CALENDAR_WORKER_URL in shared/firebase-config.js (README Step 4), then rebuild the app. '+
      'Never paste the secret iCal link into the app.</div></div>'+
      '<h2>Sample events</h2>'+(state.calendarDemo||[]).map(function(e){
        return '<div class="card"><div class="row"><div class="chip">📅</div><div class="grow">'+
        '<div class="title">'+esc(e.title)+'</div><div class="meta">'+esc(e.when)+'</div></div></div></div>';
      }).join('');
    return;
  }
  var events=calState.events||[], status=calState.status;
  var navHtml='<div class="calendar-switch">'+
    ['month','week','planner'].map(function(v){
      var label=v==='month'?'Month':(v==='week'?'Week':'Planner');
      return '<button class="btn '+(calendarView===v?'btn-accent':'btn-soft')+' btn-sm" data-calview="'+v+'">'+label+'</button>';
    }).join('')+
    '</div>'+
    '<div class="row" style="margin:8px 0"><button class="btn btn-soft btn-sm" id="cal-prev">←</button>'+
    '<div class="grow" style="text-align:center;font-weight:800">'+esc(calTitle())+'</div>'+
    '<button class="btn btn-soft btn-sm" id="cal-next">→</button></div>'+
    '<div class="row" style="margin:0 0 8px"><button class="btn btn-soft btn-sm" id="cal-today">Today</button>'+
    '<button class="btn btn-soft btn-sm" id="cal-refresh" '+(status==='loading'?'disabled':'')+'>'+(status==='loading'?'Loading...':'Refresh')+'</button></div>';

  var body='';
  if(status==='loading' && !events.length){
    body='<div class="card"><div class="title">Loading calendar...</div><div class="meta">Fetching events from your calendar worker.</div></div>';
  } else if(status==='error' && !events.length){
    body='<div class="card"><div class="title">Couldn\'t load the calendar</div><div class="meta">'+esc(calState.error||'Unknown error')+
      '</div></div>';
  } else {
    if(status==='error') body+='<div class="card"><div class="meta">⚠ '+esc(calState.error||'Refresh failed')+' - showing the last loaded events.</div></div>';
    if(calendarView==='month') body+=renderMonthCalendar(events);
    else if(calendarView==='week') body+=renderWeekCalendar(events);
    else body+=renderPlannerCalendar(events);
    var updated=CAL.formatUpdated(calState.fetchedAt);
    body+='<div class="card"><div class="meta">'+
      (updated?'Updated '+esc(updated)+' - ':'')+'Read-only - refreshes automatically'+
      (status==='loading'?' - refreshing...':'')+'</div>'+
      '<div class="meta" style="margin-top:8px">Recurring events are expanded for the shown range. The secret iCal link stays only in the Cloudflare worker.</div></div>';
  }
  app.innerHTML=head+navHtml+body;
  app.querySelectorAll('[data-calview]').forEach(function(b){ b.onclick=function(){ calendarView=b.dataset.calview; render(); ensureCalRange(); }; });
  document.getElementById('cal-prev').onclick=function(){ moveCalendar(-1); };
  document.getElementById('cal-next').onclick=function(){ moveCalendar(1); };
  document.getElementById('cal-today').onclick=function(){ calendarCursor=new Date(); render(); ensureCalRange(); };
  var btn=document.getElementById('cal-refresh'); if(btn) btn.onclick=function(){ ensureCalRange(); };
  wireCalendarDayPicks();
}
function calTitle(){
  var months=['January','February','March','April','May','June','July','August','September','October','November','December'];
  if(calendarView==='month') return months[calendarCursor.getMonth()]+' '+calendarCursor.getFullYear();
  if(calendarView==='week'){
    var days=CAL.weekDates(calendarCursor);
    return CAL.formatDayLabel(days[0], new Date())+' - '+CAL.formatDayLabel(days[6], days[0]);
  }
  return 'Next 14 days';
}
function moveCalendar(dir){
  if(calendarView==='month') calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth()+dir, 1);
  else if(calendarView==='week') calendarCursor = CAL.addDays(calendarCursor, dir*7);
  else calendarCursor = CAL.addDays(calendarCursor, dir*14);
  render(); ensureCalRange();
}
function renderMonthCalendar(events){
  var by = CAL.eventsByLocalDate(events);
  var matrix = CAL.monthMatrix(calendarCursor.getFullYear(), calendarCursor.getMonth());
  var today = CAL.dayKey(new Date());
  var out = '<div class="month-grid">';
  ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].forEach(function(d){ out+='<div class="month-head">'+d+'</div>'; });
  matrix.forEach(function(week){
    week.forEach(function(day){
      var key = CAL.dayKey(day);
      var inMonth = day.getMonth() === calendarCursor.getMonth();
      var ev = by[key] || [];
      var dots = ev.slice(0,3).map(function(){ return '<span class="month-dot"></span>'; }).join('');
      out += '<div class="month-cell'+(inMonth?'':' muted')+(key===today?' today':'')+'" data-cal-jump="'+key+'">'+
        '<div class="month-day">'+day.getDate()+'</div>'+
        '<div class="month-dots">'+dots+(ev.length>3?'<span class="month-more">+'+(ev.length-3)+'</span>':'')+'</div></div>';
    });
  });
  out += '</div>';
  // selected day detail = cursor day
  var selKey = CAL.dayKey(calendarCursor);
  var selEvents = by[selKey] || [];
  out += '<h2>'+esc(CAL.formatDayLabel(calendarCursor, new Date()))+'</h2>';
  out += selEvents.length ? selEvents.map(calEventCard).join('') : '<div class="card"><div class="meta">No events on this day.</div></div>';
  return out;
}
function renderWeekCalendar(events){
  var by = CAL.eventsByLocalDate(events);
  var days = CAL.weekDates(calendarCursor);
  var today = CAL.dayKey(new Date());
  var out = '';
  days.forEach(function(day){
    var key = CAL.dayKey(day);
    var ev = by[key] || [];
    out += '<div class="agenda-date'+(key===today?'':'')+'">'+esc(CAL.formatDayLabel(day, new Date()))+'</div>';
    out += ev.length ? ev.map(calEventCard).join('') : '<div class="card"><div class="meta">No events.</div></div>';
  });
  return '<div class="week-list">'+out+'</div>';
}
function renderPlannerCalendar(events){
  var by = CAL.eventsByLocalDate(events);
  var start = new Date();
  var out='';
  for(var i=0;i<14;i++){
    var day = CAL.addDays(start, i);
    var key = CAL.dayKey(day);
    var ev = by[key] || [];
    out += '<div class="agenda-date">'+esc(CAL.formatDayLabel(day, new Date()))+'</div>';
    out += ev.length ? ev.map(calEventCard).join('') : '<div class="card"><div class="meta">No events.</div></div>';
  }
  return out;
}
function wireCalendarDayPicks(){
  app.querySelectorAll('[data-cal-jump]').forEach(function(el){ el.onclick=function(){
    var p = String(el.getAttribute('data-cal-jump')||'').split('-');
    if(p.length===3) calendarCursor = new Date(Number(p[0]), Number(p[1])-1, Number(p[2]));
    render();
  }; });
}

function updateHub(mutator, msg){
  if(live){
    var hub=JSON.parse(JSON.stringify(state.hub));
    mutator(hub);
    // normalize in-memory shape after local mutation? saveHub validates server-side; keep local optimistic via state listeners in live mode.
    FB.saveHub(hub).then(function(){ if(msg) toast(msg); }).catch(liveFail);
    return;
  }
  mutator(state.hub);
  if(msg) toast(msg);
  save();
}
function labelToTime(s){
  var h=(HUBJ&&HUBJ.parseHourLabel)?HUBJ.parseHourLabel(s,21):21;
  var m=String(s||'').match(/:(\d{2})/);
  return (h<10?'0':'')+h+':'+(m?m[1]:'00');
}
function timeToLabel(v){
  var m=String(v||'').match(/^(\d{1,2}):(\d{2})/);
  if(!m) return v||'';
  var h=Number(m[1])%24, ap=h>=12?'PM':'AM', h12=h%12;
  if(h12===0) h12=12;
  return h12+':'+m[2]+' '+ap;
}

/* ---------- TV grid editor helpers (10 x 7, shared/grid.js) ---------- */
function tvCardStyle(e, idx){
  var G=window.FamilyHubGrid, cw=100/G.COLS, ch=100/G.ROWS;
  return 'left:calc('+(e.col*cw)+'% + 2px);top:calc('+(e.row*ch)+'% + 2px);'+
    'width:calc('+(e.w*cw)+'% - 4px);height:calc('+(e.h*ch)+'% - 4px);z-index:'+(10+(idx||0))+';';
}
function tvPlaceCard(card, e, idx){
  var G=window.FamilyHubGrid, cw=100/G.COLS, ch=100/G.ROWS;
  card.style.left='calc('+(e.col*cw)+'% + 2px)'; card.style.top='calc('+(e.row*ch)+'% + 2px)';
  card.style.width='calc('+(e.w*cw)+'% - 4px)'; card.style.height='calc('+(e.h*ch)+'% - 4px)';
  if (idx!=null) card.style.zIndex=String(10+idx);
  var sz=card.querySelector('.tvgsize'); if (sz) sz.textContent=e.w+'x'+e.h;
}
function tvSaveLayout(pageId, layout, msg){
  updateHub(function(h){
    var p=h.pages.find(function(x){return x.id===pageId;});
    if (!p) return;
    p.layout=layout.map(function(x){return {widget:x.widget,col:x.col,row:x.row,w:x.w,h:x.h};});
    p.widgets=p.layout.map(function(x){return x.widget;});
  }, msg);
}
function tvWireGrid(editPage, layout){
  var G=window.FamilyHubGrid;
  var gridEl=document.getElementById('tvgrid'), toolsEl=document.getElementById('tvtools');
  if (!G || !gridEl || !toolsEl || !editPage) return;
  function paintTools(){
    var sel=layout.find(function(e){return e.widget===tvSelected;});
    var html='<div class="card">';
    if (sel){
      html+='<div class="row"><div class="grow"><div class="title">'+esc(G.labelFor(sel.widget))+'</div>'+
        '<div class="meta">col '+sel.col+', row '+sel.row+' - '+sel.w+' x '+sel.h+' cells</div></div></div>'+
        '<div class="chips">'+
        '<button class="btn btn-soft btn-sm" data-act="w-"'+(sel.w<=1?' disabled':'')+'>W -</button>'+
        '<button class="btn btn-soft btn-sm" data-act="w+"'+(sel.col+sel.w>=G.COLS?' disabled':'')+'>W +</button>'+
        '<button class="btn btn-soft btn-sm" data-act="h-"'+(sel.h<=1?' disabled':'')+'>H -</button>'+
        '<button class="btn btn-soft btn-sm" data-act="h+"'+(sel.row+sel.h>=G.ROWS?' disabled':'')+'>H +</button>'+
        '<button class="btn btn-soft btn-sm" data-act="front">Bring to front</button>'+
        '<button class="btn btn-soft btn-sm" data-act="remove">Remove</button></div>';
    } else {
      html+='<div class="meta">Tap a card to select it, drag a card to move it, or drag its corner to resize. Everything snaps to the 10 x 7 grid. Overlap is OK - the card you move goes to the front.</div>';
    }
    html+='<div class="chips">'+G.CATALOG.map(function(c){
      var has=layout.some(function(e){return e.widget===c.id;});
      return '<button class="btn btn-soft btn-sm" data-add="'+c.id+'"'+(has?' disabled':'')+'>'+
        (has?'✓ ':'+ ')+esc(c.label)+'</button>';
    }).join('')+'</div></div>';
    toolsEl.innerHTML=html;
  }
  paintTools();
  var drag=null;
  gridEl.addEventListener('pointerdown', function(ev){
    var cardEl=ev.target.closest?ev.target.closest('.tvgcard'):null;
    if (!cardEl) return;
    var widget=cardEl.getAttribute('data-widget');
    var entry=layout.find(function(e){return e.widget===widget;});
    if (!entry) return;
    var resizing=!!(ev.target.closest && ev.target.closest('.tvgresize'));
    tvSelected=widget;
    gridEl.querySelectorAll('.tvgcard').forEach(function(c){
      var on=(c===cardEl);
      c.classList.toggle('sel', on);
      c.style.zIndex=on?'50':String(10+Number(c.getAttribute('data-idx')||0));
    });
    paintTools();
    drag={widget:widget,card:cardEl,resizing:resizing,startX:ev.clientX,startY:ev.clientY,
      entry:{col:entry.col,row:entry.row,w:entry.w,h:entry.h},moved:false,cand:null};
    window.fhDragging = true;
    try{ gridEl.setPointerCapture(ev.pointerId); }catch(e){}
    ev.preventDefault();
  });
  gridEl.addEventListener('pointermove', function(ev){
    if (!drag) return;
    var gw=gridEl.clientWidth||1, gh=gridEl.clientHeight||1;
    var dx=Math.round((ev.clientX-drag.startX)/gw*G.COLS);
    var dy=Math.round((ev.clientY-drag.startY)/gh*G.ROWS);
    if (dx!==0 || dy!==0) drag.moved=true;
    var e=drag.entry, cand;
    if (drag.resizing){
      cand={widget:drag.widget,col:e.col,row:e.row,
        w:Math.max(1,Math.min(G.COLS-e.col,e.w+dx)),
        h:Math.max(1,Math.min(G.ROWS-e.row,e.h+dy))};
    } else {
      cand={widget:drag.widget,
        col:Math.max(0,Math.min(G.COLS-e.w,e.col+dx)),
        row:Math.max(0,Math.min(G.ROWS-e.h,e.row+dy)),w:e.w,h:e.h};
    }
    drag.cand=cand;
    tvPlaceCard(drag.card, cand);
    ev.preventDefault();
  });
  function endDrag(cancelled){
    if (!drag) return;
    var d=drag; drag=null;
    window.fhDragging = false;
    if (cancelled || !d.moved || !d.cand){
      tvPlaceCard(d.card, d.entry, Number(d.card.getAttribute('data-idx')||0));
      paintTools();
      return;
    }
    var c=d.cand;
    var next=layout.filter(function(x){return x.widget!==d.widget;}).map(function(x){
      return {widget:x.widget,col:x.col,row:x.row,w:x.w,h:x.h};
    });
    next.push({widget:d.widget,col:c.col,row:c.row,w:c.w,h:c.h});
    tvSaveLayout(editPage.id, next, 'TV layout saved');
  }
  gridEl.addEventListener('pointerup', function(){ endDrag(false); });
  gridEl.addEventListener('pointercancel', function(){ endDrag(true); });
  toolsEl.addEventListener('click', function(ev){
    var b=ev.target.closest?ev.target.closest('button'):null;
    if (!b || b.disabled) return;
    var add=b.getAttribute('data-add'), act=b.getAttribute('data-act');
    if (add){
      var added=G.addWidget(layout, add);
      if (!added){ toast('Could not add '+G.labelFor(add)); return; }
      tvSelected=add;
      tvSaveLayout(editPage.id, added, G.labelFor(add)+' added to the grid');
      return;
    }
    var sel=layout.find(function(e){return e.widget===tvSelected;});
    if (!sel) return;
    var next=null, msg='TV layout saved';
    if (act==='w-') next=G.resizeWidget(layout, sel.widget, sel.w-1, sel.h);
    else if (act==='w+') next=G.resizeWidget(layout, sel.widget, sel.w+1, sel.h);
    else if (act==='h-') next=G.resizeWidget(layout, sel.widget, sel.w, sel.h-1);
    else if (act==='h+') next=G.resizeWidget(layout, sel.widget, sel.w, sel.h+1);
    else if (act==='front') next=G.bringToFront(layout, sel.widget);
    else if (act==='remove'){ next=G.removeWidget(layout, sel.widget); tvSelected=null; msg=G.labelFor(sel.widget)+' removed'; }
    if (next) tvSaveLayout(editPage.id, next, msg);
  });
}

function resizeImageFile(file, maxW, maxH, quality){
  return new Promise(function(resolve, reject){
    var reader = new FileReader();
    reader.onerror = function(){ reject(new Error('Could not read the photo')); };
    reader.onload = function(){
      var img = new Image();
      img.onerror = function(){ reject(new Error('Could not load the photo')); };
      img.onload = function(){
        var w = img.width || 1, h = img.height || 1;
        var scale = Math.min(1, maxW / w, maxH / h);
        var cw = Math.max(1, Math.round(w * scale));
        var ch = Math.max(1, Math.round(h * scale));
        var canvas = document.createElement('canvas');
        canvas.width = cw; canvas.height = ch;
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0,0,cw,ch);
        ctx.drawImage(img, 0, 0, cw, ch);
        canvas.toBlob(function(blob){
          if(!blob){ reject(new Error('Could not prepare the photo')); return; }
          resolve(blob);
        }, 'image/jpeg', quality || 0.84);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}


var mealSaveTimer = null;
function scheduleSaveMeals(){
  if(mealSaveTimer) clearTimeout(mealSaveTimer);
  mealSaveTimer = setTimeout(function(){
    mealSaveTimer = null;
    if(!state) return;
    var meals = FH.normalizeMeals(state.meals);
    if(live){ FB.saveMeals(meals).catch(liveFail); }
    else { state.meals = meals; FH.saveState(state); }
  }, 500);
}
function scheduleSavePantry(){
  var pantry = FH.normalizePantry(state.pantry);
  if(live){ FB.savePantry(pantry).catch(liveFail); }
  else { state.pantry = pantry; FH.saveState(state); }
}


var mealSaveTimer = null;
function scheduleSaveMeals(){
  if(mealSaveTimer) clearTimeout(mealSaveTimer);
  mealSaveTimer = setTimeout(function(){
    mealSaveTimer = null;
    if(!state) return;
    var meals = FH.normalizeMeals(state.meals);
    if(live){ FB.saveMeals(meals).catch(liveFail); }
    else { state.meals = meals; FH.saveState(state); }
  }, 500);
}
function scheduleSavePantry(){
  var pantry = FH.normalizePantry(state.pantry);
  if(live){ FB.savePantry(pantry).catch(liveFail); }
  else { state.pantry = pantry; FH.saveState(state); }
}
function hubListPage(title, sub, listName, placeholder){
  var list = (state.hub && Array.isArray(state.hub[listName])) ? state.hub[listName] : [];
  app.innerHTML = '<h1>'+esc(title)+'</h1><p class="sub">'+esc(sub)+'</p>'+
    '<div class="card">'+
    (list.length ? list.map(function(item,i){
      return '<div class="row" style="margin:8px 0"><div class="grow title">'+esc(item)+'</div>'+
        '<button class="btn btn-soft btn-sm" data-list-del="'+i+'">Done</button></div>';
    }).join('') : '<div class="meta">Nothing on the list.</div>')+
    '<div class="row" style="margin-top:10px"><input id="list-add" placeholder="'+esc(placeholder)+'" style="margin:0">'+
    '<button class="btn btn-soft btn-sm" id="list-add-btn">Add</button></div></div>';
  app.querySelectorAll('[data-list-del]').forEach(function(btn){
    btn.onclick=function(){ var i=Number(btn.getAttribute('data-list-del')); updateHub(function(h){ if(Array.isArray(h[listName])) h[listName].splice(i,1); }); };
  });
  document.getElementById('list-add-btn').onclick=function(){ var inp=document.getElementById('list-add'); var v=inp?inp.value.trim():''; if(!v) return; updateHub(function(h){ if(!Array.isArray(h[listName])) h[listName]=[]; h[listName].push(v); }); };
  document.getElementById('list-add').onkeydown=function(e){ if(e.key==='Enter'){ e.preventDefault(); document.getElementById('list-add-btn').click(); } };
}

function viewShopping(){
  hubListPage('Shopping List', 'Grocery/shopping items. This list is separate from the To-Do list.', 'shopping', 'Add shopping item...');
}
function viewTodo(){
  hubListPage('To-Do List', 'Family to-do items. This list is separate from the Shopping list.', 'todo', 'Add to-do item...');
}

function viewPantry(){
  var today = FH.ymdLocal(new Date());
  if(!Array.isArray(state.pantry)) state.pantry = [];
  var pantry = FH.normalizePantry(state.pantry).slice().sort(function(a,b){
    var ea=a.expiresOn||'9999-99-99', eb=b.expiresOn||'9999-99-99';
    if(ea!==eb) return ea<eb?-1:1;
    return (a.name||'').localeCompare(b.name||'');
  });
  app.innerHTML = '<h1>Pantry</h1><p class="sub">Track pantry inventory and expiration dates.</p>'+
    '<div class="card"><div class="title">Add pantry item</div>'+
      '<label>Item name</label><input id="pantry-name" placeholder="Milk, rice, chicken...">'+
      '<div class="grid2"><div><label>Quantity</label><input id="pantry-qty" placeholder="2 boxes"></div>'+
      '<div><label>Expires on</label><input id="pantry-exp" type="date"></div></div>'+
      '<label>Category (optional)</label><input id="pantry-cat" placeholder="Fridge, freezer, pantry...">'+
      '<button class="btn btn-accent" id="pantry-add">Add pantry item</button></div>'+
    (pantry.length ? pantry.map(function(p){
      var st = FH.pantryStatus(p.expiresOn, today);
      var badge = st==='expired' ? '<span class="pill" style="background:#fde8ec;color:#c1121f">Expired</span>' :
                  st==='soon' ? '<span class="pill" style="background:#fff7d6;color:#8a5a00">Expires soon</span>' :
                  p.expiresOn ? '<span class="pill">OK</span>' : '';
      return '<div class="card"><div class="row"><div class="grow"><div class="title">'+esc(p.name)+'</div>'+
        '<div class="meta">'+(p.qty?esc(p.qty)+' · ':'')+(p.category?esc(p.category)+' · ':'')+(p.expiresOn?'Expires '+esc(p.expiresOn):'No expiration date')+'</div></div>'+badge+'</div>'+
        '<div class="chips"><button class="btn btn-soft btn-sm" data-pantry-edit="'+esc(p.id)+'">Edit</button>'+
        '<button class="btn btn-soft btn-sm" data-pantry-del="'+esc(p.id)+'">Delete</button></div></div>';
    }).join('') : '<div class="card"><div class="meta">No pantry items yet.</div></div>');

  document.getElementById('pantry-add').onclick=function(){
    var name=document.getElementById('pantry-name').value;
    var qty=document.getElementById('pantry-qty').value;
    var exp=document.getElementById('pantry-exp').value;
    var cat=document.getElementById('pantry-cat').value;
    var r = FH.addPantryItem(state, {name:name, qty:qty, expiresOn:exp, category:cat}, Date.now());
    if(!r.ok){ toast(r.error); return; }
    scheduleSavePantry();
    toast('Pantry item added');
    render();
  };
  app.querySelectorAll('[data-pantry-del]').forEach(function(btn){
    btn.onclick=function(){
      var id = btn.getAttribute('data-pantry-del');
      if(!confirm('Delete this pantry item?')) return;
      var r = FH.deletePantryItem(state, id);
      if(!r.ok){ toast(r.error); return; }
      scheduleSavePantry(); render();
    };
  });
  app.querySelectorAll('[data-pantry-edit]').forEach(function(btn){
    btn.onclick=function(){
      var id = btn.getAttribute('data-pantry-edit');
      var item = (state.pantry||[]).find(function(p){ return p.id===id; });
      if(!item) return;
      modal = { kind:'pantry', id:id }; render();
    };
  });
}

function viewMeals(){
  var today = FH.ymdLocal(new Date());
  if(!state.meals) state.meals = {days:{}};
  var start = viewMeals._start || today;
  var showDays = viewMeals._showDays || 14;
  var days = FH.mealDays(start, 60);
  var visible = days.slice(0, showDays);

  function mealCard(ymd){
    var d = new Date(Number(ymd.slice(0,4)), Number(ymd.slice(5,7))-1, Number(ymd.slice(8,10)));
    var label = d.toLocaleDateString(undefined,{weekday:'short', month:'short', day:'numeric'});
    var m = (state.meals.days && state.meals.days[ymd]) || FH.emptyMealDay();
    var isToday = ymd===today;
    return '<div class="card" style="'+(isToday?'border:2px solid var(--gold);':'')+'">'+
      '<div class="row"><div class="grow"><div class="title">'+esc(label)+(isToday?' <span class="pill">Today</span>':'')+'</div>'+
      '<div class="meta">'+esc(ymd)+'</div></div></div>'+
      '<label>Breakfast</label><input data-meal="'+esc(ymd)+'" data-meal-field="breakfast" value="'+esc(m.breakfast||'')+'" placeholder="Breakfast">'+
      '<label>Lunch</label><input data-meal="'+esc(ymd)+'" data-meal-field="lunch" value="'+esc(m.lunch||'')+'" placeholder="Lunch">'+
      '<label>Dinner</label><input data-meal="'+esc(ymd)+'" data-meal-field="dinner" value="'+esc(m.dinner||'')+'" placeholder="Dinner">'+
      '<label>Snack / notes</label><input data-meal="'+esc(ymd)+'" data-meal-field="snack" value="'+esc(m.snack||'')+'" placeholder="Snack">'+
      '<label>Note</label><input data-meal="'+esc(ymd)+'" data-meal-field="note" value="'+esc(m.note||'')+'" placeholder="Notes for the day">'+
      '</div>';
  }

  app.innerHTML = '<h1>Meal Planner</h1><p class="sub">Plan meals day by day. Pantry and shopping/to-do lists are on their own pages.</p>'+
    '<div class="row" style="margin:8px 0;flex-wrap:wrap">'+
      '<button class="btn btn-soft btn-sm" id="meals-goto-pantry">🥫 Pantry</button>'+
      '<button class="btn btn-soft btn-sm" id="meals-goto-shopping">🛒 Shopping list</button>'+
      '<button class="btn btn-soft btn-sm" id="meals-goto-todo">✅ To-do list</button>'+
    '</div>'+
    '<div class="row" style="margin:8px 0;flex-wrap:wrap">'+
      '<button class="btn btn-soft btn-sm" id="meals-prev">← Earlier</button>'+
      '<button class="btn btn-soft btn-sm" id="meals-today">Today</button>'+
      '<button class="btn btn-soft btn-sm" id="meals-next">Later →</button>'+
      '<button class="btn btn-soft btn-sm" id="meals-more">Show more days</button>'+
    '</div>'+
    '<h2>Meal planner (60 days)</h2>'+
    '<div class="meta" style="margin-bottom:8px">Showing '+visible.length+' of 60 days starting '+esc(start)+'. Changes save automatically.</div>'+
    visible.map(mealCard).join('')+
    (showDays < 60 ? '<button class="btn btn-soft" id="meals-more2">Show more days</button>' : '');

  app.querySelectorAll('[data-meal]').forEach(function(inp){
    inp.addEventListener('input', function(){
      var ymd = inp.getAttribute('data-meal');
      var field = inp.getAttribute('data-meal-field');
      if(!ymd || !field) return;
      if(!state.meals || !state.meals.days) state.meals = {days:{}};
      var cur = state.meals.days[ymd] || FH.emptyMealDay();
      cur[field] = inp.value;
      FH.setMealDay(state, ymd, cur);
      scheduleSaveMeals();
    });
  });
  document.getElementById('meals-prev').onclick=function(){ viewMeals._start = FH.addDaysYmd(start, -14); render(); };
  document.getElementById('meals-next').onclick=function(){ viewMeals._start = FH.addDaysYmd(start, 14); render(); };
  document.getElementById('meals-today').onclick=function(){ viewMeals._start = today; viewMeals._showDays = 14; render(); };
  document.getElementById('meals-more').onclick=function(){ viewMeals._showDays = Math.min(60, showDays + 14); render(); };
  var more2=document.getElementById('meals-more2'); if(more2) more2.onclick=function(){ viewMeals._showDays = Math.min(60, showDays + 14); render(); };
  document.getElementById('meals-goto-pantry').onclick=function(){ tab='pantry'; render(); window.scrollTo(0,0); };
  document.getElementById('meals-goto-shopping').onclick=function(){ tab='shopping'; render(); window.scrollTo(0,0); };
  document.getElementById('meals-goto-todo').onclick=function(){ tab='todo'; render(); window.scrollTo(0,0); };
}

function viewTv(){
  var G=window.FamilyHubGrid;
  var pages=state.hub.pages;
  var tvPage=pages.find(function(p){return p.id===state.hub.currentPageId;}) || pages[0];
  var editPage=pages.find(function(p){return p.id===tvEditPage;});
  if (!editPage || editPage.type==='slideshow') editPage=null;
  if (!editPage) editPage=(tvPage && tvPage.type!=='slideshow') ? tvPage : (pages.find(function(p){return p.type==='widgets';}) || pages[0]);
  tvEditPage=editPage ? editPage.id : null;
  var layout=(editPage && G) ? G.layoutForPage(editPage) : [];
  if (tvSelected && !layout.some(function(e){return e.widget===tvSelected;})) tvSelected=null;
  var onTv=!!(tvPage && editPage && tvPage.id===editPage.id);
  var gridHtml=layout.map(function(e,i){
    return '<div class="tvgcard'+(tvSelected===e.widget?' sel':'')+'" data-widget="'+esc(e.widget)+'" data-idx="'+i+'" style="'+tvCardStyle(e,i)+'">'+
      '<div class="tvgname">'+esc(G?G.labelFor(e.widget):e.widget)+'</div>'+
      '<div class="tvgsize">'+e.w+'x'+e.h+'</div>'+
      '<div class="tvgresize" aria-label="Resize"></div></div>';
  }).join('');
  var ss=state.hub.slideshow||{enabled:true,secondsPerPhoto:8,photos:[]};
  var photos=Array.isArray(ss.photos)?ss.photos:[];
  var nd=state.hub.nightDim||{enabled:true,start:'9:00 PM',end:'7:00 AM'};
  app.innerHTML='<h1>TV Hub</h1><p class="sub">Control what the Roku family hub shows. Changes sync through Firebase; '+
   'in demo they save on this device.</p>'+
   '<h2>TV layout - 10 x 7 grid</h2>'+
   '<div class="tvgrid" id="tvgrid">'+gridHtml+'</div>'+
   '<div class="tvglegend">Editing <b>'+esc(editPage?editPage.name:'')+'</b>'+(onTv?' (on TV)':' - press Show now to put it on TV')+
   '. Drag to move, corner to resize; snaps to the grid.</div>'+
   '<div id="tvtools"></div>'+
   '<h2>Pages</h2>'+state.hub.pages.map(function(p, idx){
     var isMain = p.id==='main';
     return '<div class="card"><div class="row"><div class="grow"><div class="title">'+esc(p.name)+'</div>'+
     '<div class="meta">'+esc(p.type)+' - '+(G?G.widgetsOf(G.layoutForPage(p)).join(', '):(p.widgets||[]).join(', '))+'</div></div>'+
     (p.id===state.hub.currentPageId?'<span class="pill">ON TV</span>':
       '<button class="btn btn-accent btn-sm" data-show="'+esc(p.id)+'">Show now</button>')+
     '</div>'+
     '<div class="chips">'+
     (p.type!=='slideshow' && editPage && p.id!==editPage.id ? '<button class="btn btn-soft btn-sm" data-edit-page="'+esc(p.id)+'">Edit</button>':'')+
     '<button class="btn btn-soft btn-sm" data-page-up="'+esc(p.id)+'"'+(idx===0?' disabled':'')+'>Up</button>'+
     '<button class="btn btn-soft btn-sm" data-page-down="'+esc(p.id)+'"'+(idx===state.hub.pages.length-1?' disabled':'')+'>Down</button>'+
     (!isMain?'<button class="btn btn-soft btn-sm" data-page-del="'+esc(p.id)+'">Delete</button>':'<span class="pill">Main protected</span>')+
     '</div></div>';
   }).join('')+
   '<div class="card"><label>New page name</label><input id="np-name" placeholder="Projects">'+
   '<button class="btn btn-soft" id="np-add">+ Add page</button></div>'+
   '<h2>Slideshow & night dim</h2><div class="card">'+
   '<div class="row"><div class="grow"><div class="title">Photo slideshow</div><div class="meta">'+
   (ss.secondsPerPhoto||8)+' seconds per photo - '+photos.length+' photo'+(photos.length===1?'':'s')+'</div></div>'+
   '<button class="btn btn-soft btn-sm" id="ss-toggle">'+(ss.enabled?'On':'Off')+'</button></div>'+
   '<label>Seconds per photo</label><input id="ss-secs" type="number" min="2" max="3600" value="'+(ss.secondsPerPhoto||8)+'">'+
   photos.map(function(u,i){ return '<div class="row" style="margin-top:8px"><div class="grow meta" style="word-break:break-all">'+esc(u)+'</div>'+
     '<button class="btn btn-soft btn-sm" data-photo-del="'+i+'">Remove</button></div>'; }).join('')+
   '<label>Add photo URL (https://...)</label><input id="ss-photo" placeholder="https://.../photo.jpg">'+
   '<div class="chips"><button class="btn btn-soft" id="ss-photo-add">Add URL</button>'+
   '<label class="btn btn-soft" style="margin:0;cursor:pointer">Upload photo<input id="ss-photo-file" type="file" accept="image/*" style="display:none"></label></div>'+
   '<div class="meta">Photo uploads are compressed on-device before upload. In live mode uploads use the media worker; in demo mode the photo stays on this device.</div>'+
   '<div class="row" style="margin-top:14px"><div class="grow"><div class="title">Night dim</div><div class="meta">'+
   esc(nd.start)+' - '+esc(nd.end)+'</div></div>'+
   '<button class="btn btn-soft btn-sm" id="nd-toggle">'+(nd.enabled?'On':'Off')+'</button></div>'+
   '<div class="grid2"><div><label>Dim starts</label><input id="nd-start" type="time" value="'+labelToTime(nd.start)+'"></div>'+
   '<div><label>Dim ends</label><input id="nd-end" type="time" value="'+labelToTime(nd.end)+'"></div></div>'+
   '<button class="btn btn-accent" id="send-tv" style="margin-top:14px">Send to TV</button></div>'+
   '<h2>Weather (TV widget)</h2><div class="card">'+
   '<div class="meta">Used by the Roku Weather widget (10-day forecast). No API key needed. Use a city name label and the location latitude/longitude.</div>'+
   '<label>Location label</label><input id="tv-weather-label" value="'+esc((state.hub.weather&&state.hub.weather.label)||'')+'" placeholder="Fort Worth, TX">'+
   '<div class="grid2"><div><label>Latitude</label><input id="tv-weather-lat" value="'+esc((state.hub.weather&&state.hub.weather.lat)!=null?state.hub.weather.lat:'')+'" placeholder="32.7555"></div>'+
   '<div><label>Longitude</label><input id="tv-weather-lon" value="'+esc((state.hub.weather&&state.hub.weather.lon)!=null?state.hub.weather.lon:'')+'" placeholder="-97.3308"></div></div>'+
   '<label>Units</label><select id="tv-weather-units"><option value="fahrenheit"'+(((state.hub.weather&&state.hub.weather.units)||'fahrenheit')!=='celsius'?' selected':'')+'>Fahrenheit</option><option value="celsius"'+(((state.hub.weather&&state.hub.weather.units)==='celsius')?' selected':'')+'>Celsius</option></select>'+
   '<button class="btn btn-soft" id="tv-weather-save" style="margin-top:10px">Save weather location</button></div>'+
   '<h2>Shopping list (shows on TV)</h2><div class="card">'+
   (state.hub.shopping||[]).map(function(s,i){return '<div class="row"><div class="grow title">'+esc(s)+'</div>'+
     '<button class="btn btn-soft btn-sm" data-shop-del="'+i+'">Done</button></div>';}).join('')+
   '<label>Add item</label><input id="shop-add" placeholder="Bread">'+
   '<button class="btn btn-soft" id="shop-btn">Add</button></div>'+
   '<h2>To-Do list (shows on TV)</h2><div class="card">'+
   ((state.hub.todo||[]).length ? (state.hub.todo||[]).map(function(s,i){return '<div class="row"><div class="grow title">'+esc(s)+'</div>'+
     '<button class="btn btn-soft btn-sm" data-todo-del="'+i+'">Done</button></div>';}).join('') : '<div class="meta">Nothing on the to-do list.</div>')+
   '<label>Add to-do item</label><input id="todo-add" placeholder="Take out trash">'+
   '<button class="btn btn-soft" id="todo-btn">Add</button></div>';
  app.querySelectorAll('[data-show]').forEach(function(b){ b.onclick=function(){
    tvEditPage=null; tvSelected=null;
    updateHub(function(h){ h.currentPageId=b.dataset.show; },'Showing on TV'); }; });
  app.querySelectorAll('[data-edit-page]').forEach(function(b){ b.onclick=function(){
    tvEditPage=b.dataset.editPage; tvSelected=null; render(); }; });
  app.querySelectorAll('[data-page-up]').forEach(function(b){ b.onclick=function(){
    var id=b.dataset.pageUp;
    if(live){ var hub=JSON.parse(JSON.stringify(state.hub)); var r=FH.moveHubPage(hub,id,-1); if(!r.ok){toast(r.error);return;} FB.saveHub(hub).then(function(){toast('Page moved');}).catch(liveFail); return; }
    var r=FH.moveHubPage(state.hub,id,-1); if(!r.ok){toast(r.error);return;} save(); }; });
  app.querySelectorAll('[data-page-down]').forEach(function(b){ b.onclick=function(){
    var id=b.dataset.pageDown;
    if(live){ var hub=JSON.parse(JSON.stringify(state.hub)); var r=FH.moveHubPage(hub,id,1); if(!r.ok){toast(r.error);return;} FB.saveHub(hub).then(function(){toast('Page moved');}).catch(liveFail); return; }
    var r=FH.moveHubPage(state.hub,id,1); if(!r.ok){toast(r.error);return;} save(); }; });
  app.querySelectorAll('[data-page-del]').forEach(function(b){ b.onclick=function(){
    var id=b.dataset.pageDel; var p=state.hub.pages.find(function(x){return x.id===id;});
    if(!p) return; if(p.id==='main'){ toast('Main hub cannot be deleted'); return; }
    if(!confirm('Delete page "'+p.name+'"?')) return;
    if(tvEditPage===id) tvEditPage=null;
    if(live){ var hub=JSON.parse(JSON.stringify(state.hub)); var r=FH.deleteHubPage(hub,id); if(!r.ok){toast(r.error);return;} FB.saveHub(hub).then(function(){toast('Page deleted');}).catch(liveFail); return; }
    var r=FH.deleteHubPage(state.hub,id); if(!r.ok){toast(r.error);return;} save(); }; });
  document.getElementById('np-add').onclick=function(){
    var n=document.getElementById('np-name').value.trim(); if(!n){toast('Name the page');return;}
    var ids=['calendar','chores'], lay=G?G.packLayout(ids):[];
    updateHub(function(h){ h.pages.push({id:'page-'+Date.now(),name:n,type:'widgets',
      widgets:ids,layout:lay}); },'Page added'); };
  if (editPage && G) tvWireGrid(editPage, layout);
  document.getElementById('ss-toggle').onclick=function(){
    updateHub(function(h){ if(!h.slideshow) h.slideshow={enabled:true,secondsPerPhoto:8,photos:[]}; h.slideshow.enabled=!h.slideshow.enabled; }); };
  document.getElementById('nd-toggle').onclick=function(){
    updateHub(function(h){ if(!h.nightDim) h.nightDim={enabled:true,start:'9:00 PM',end:'7:00 AM'}; h.nightDim.enabled=!h.nightDim.enabled; }); };
  document.getElementById('ss-photo-add').onclick=function(){
    var url=document.getElementById('ss-photo').value.trim();
    if(!/^https?:\/\//i.test(url)){ toast('Use an http(s) photo URL'); return; }
    if(photos.length>=60){ toast('Photo list is full (60 max)'); return; }
    updateHub(function(h){ if(!h.slideshow) h.slideshow={enabled:true,secondsPerPhoto:8,photos:[]};
      if(!Array.isArray(h.slideshow.photos)) h.slideshow.photos=[];
      h.slideshow.photos.push(url); },'Photo added to slideshow'); };
  var photoFile=document.getElementById('ss-photo-file');
  if(photoFile) photoFile.onchange=function(e){
    var f=e.target.files && e.target.files[0]; if(!f) return;
    if(photos.length>=60){ toast('Photo list is full (60 max)'); e.target.value=''; return; }
    toast('Preparing photo...');
    resizeImageFile(f, 1600, 1600, 0.84).then(function(blob){
      if(live){
        if(!FB || !FB.uploadMedia){ throw new Error('Photo upload is not available yet.'); }
        return FB.uploadMedia(blob, 'photos').then(function(url){
          updateHub(function(h){ if(!h.slideshow) h.slideshow={enabled:true,secondsPerPhoto:8,photos:[]};
            if(!Array.isArray(h.slideshow.photos)) h.slideshow.photos=[]; h.slideshow.photos.push(url); }, 'Photo uploaded');
        });
      }
      // Demo mode: store a data URL locally.
      return new Promise(function(resolve, reject){
        var r=new FileReader(); r.onerror=function(){ reject(new Error('Could not read photo')); };
        r.onload=function(){ updateHub(function(h){ if(!h.slideshow) h.slideshow={enabled:true,secondsPerPhoto:8,photos:[]};
          if(!Array.isArray(h.slideshow.photos)) h.slideshow.photos=[]; h.slideshow.photos.push(String(r.result||'')); }, 'Photo added'); resolve(); };
        r.readAsDataURL(blob);
      });
    }).catch(function(err){ liveFail(err); }).finally(function(){ e.target.value=''; });
  };
  app.querySelectorAll('[data-photo-del]').forEach(function(b){ b.onclick=function(){
    var i=Number(b.dataset.photoDel);
    updateHub(function(h){ if(h.slideshow&&Array.isArray(h.slideshow.photos)) h.slideshow.photos.splice(i,1); },'Photo removed'); }; });
  document.getElementById('send-tv').onclick=function(){
    var secs=Number(document.getElementById('ss-secs').value)||8;
    secs=Math.max(2,Math.min(3600,Math.round(secs)));
    var start=timeToLabel(document.getElementById('nd-start').value)||'9:00 PM';
    var end=timeToLabel(document.getElementById('nd-end').value)||'7:00 AM';
    updateHub(function(h){ if(!h.slideshow) h.slideshow={enabled:true,secondsPerPhoto:8,photos:[]};
      h.slideshow.secondsPerPhoto=secs;
      if(!h.nightDim) h.nightDim={enabled:true};
      h.nightDim.start=start; h.nightDim.end=end; },'Sent to TV ✓'); };
  app.querySelectorAll('[data-shop-del]').forEach(function(b){ b.onclick=function(){
    var i=Number(b.dataset.shopDel);
    updateHub(function(h){h.shopping.splice(i,1);}); }; });
  document.getElementById('shop-btn').onclick=function(){
    var v=document.getElementById('shop-add').value.trim(); if(!v)return;
    updateHub(function(h){h.shopping.push(v);}); };
  app.querySelectorAll('[data-todo-del]').forEach(function(b){ b.onclick=function(){
    var i=Number(b.dataset.todoDel);
    updateHub(function(h){ if(Array.isArray(h.todo)) h.todo.splice(i,1); }); }; });
  var tdb=document.getElementById('todo-btn');
  if(tdb) tdb.onclick=function(){ var v=document.getElementById('todo-add').value.trim(); if(!v)return; updateHub(function(h){ if(!Array.isArray(h.todo)) h.todo=[]; h.todo.push(v); }); };
  var ws=document.getElementById('tv-weather-save');
  if(ws) ws.onclick=function(){
    var label=document.getElementById('tv-weather-label').value.trim().slice(0,60);
    var latRaw=document.getElementById('tv-weather-lat').value.trim();
    var lonRaw=document.getElementById('tv-weather-lon').value.trim();
    var units=document.getElementById('tv-weather-units').value==='celsius'?'celsius':'fahrenheit';
    var lat = latRaw==='' ? null : Number(latRaw);
    var lon = lonRaw==='' ? null : Number(lonRaw);
    if(latRaw!=='' && (!isFinite(lat) || lat < -90 || lat > 90)){ toast('Latitude must be between -90 and 90'); return; }
    if(lonRaw!=='' && (!isFinite(lon) || lon < -180 || lon > 180)){ toast('Longitude must be between -180 and 180'); return; }
    updateHub(function(h){ h.weather = { label:label, lat:lat, lon:lon, units:units }; }, 'Weather location saved');
  };
}

function locBgSupported(){
  var P=window.FamilyHubPermissions;
  return !!(P && P.backgroundSupported && P.backgroundSupported());
}
function fmtLocAge(ms){
  if(!ms) return '';
  var min=Math.max(0, Math.round((Date.now()-ms)/60000));
  if(min<1) return 'just now';
  if(min<60) return min+' min ago';
  return Math.round(min/60)+' hr ago';
}
function locHelpText(){
  return 'Opt-in. Shares this phone\'s GPS location to the family (for the Roku TV map). '+
    'While app is open it updates every 5 minutes. Tap Enable background and allow "All the time" so it keeps updating after you close or swipe away the app. '+
    'Android shows a persistent notification with a Stop sharing button; force-stopping the app or restarting the phone stops sharing.';
}
function locBgLabel(){
  if(!locBgSupported()) return 'Not available on this app version - updates while the app is open only';
  if(locBgRunning){
    var extra = locBg.lastError ? (' - last sync issue: '+locBg.lastError) : (locBg.lastUpdate ? (' - updated '+fmtLocAge(locBg.lastUpdate)) : ' - waiting for first update');
    return 'ON - updates while the app is closed'+extra;
  }
  if(locSharing){
    if(!locBg.backgroundPermission) return 'OFF - allow "All the time" to keep sharing when closed';
    return 'OFF - tap Enable background';
  }
  return locBg.backgroundPermission ? 'Ready when sharing starts' : 'Off - needs location permission';
}
function locPillText(){
  if(locSharing){
    if(locStatus==='gps-off') return 'Phone location off';
    if(locStatus==='error') return 'Sharing ON (location issue)';
    if(locStatus==='waiting' || locStatus==='asking') return 'Sharing ON (locating...)';
    if(locBgRunning) return 'Sharing ON - Background';
    if(locBgSupported()) return 'Sharing ON - App open only';
    return 'Sharing ON';
  }
  if(locStatus==='denied') return 'Location permission off';
  if(locStatus==='gps-off') return 'Phone location off';
  if(locStatus==='asking') return 'Asking permission...';
  if(locStatus==='error' || locStatus==='unavailable') return 'Location unavailable';
  return 'Sharing OFF';
}
function locPermLabel(){
  if(locPermission==='granted') return 'Granted';
  if(locPermission==='denied') return 'Blocked';
  if(locPermission==='prompt') return 'Ask when used';
  return 'Unknown';
}
function applyLocPermissionDom(){
  var el=document.getElementById('loc-perm'); if(el) el.textContent=locPermLabel();
  var pill=document.getElementById('loc-pill'); if(pill) pill.textContent=locPillText();
  var bgEl=document.getElementById('loc-bg-status'); if(bgEl) bgEl.textContent=locBgLabel();
  var msg=document.getElementById('loc-status'); if(msg) msg.textContent=locMsg || locHelpText();
  var startBtn=document.getElementById('loc-share-start');
  if(startBtn) startBtn.disabled = locSharing || locBusy;
  var stopBtn=document.getElementById('loc-share-stop'); if(stopBtn) stopBtn.disabled = ((!locSharing && !locBgRunning && locStatus==='off') || locBgBusy);
  var nowBtn=document.getElementById('loc-share-now'); if(nowBtn) nowBtn.disabled = ((!locSharing && !locBgRunning) || locBusy);
  var bgBtn=document.getElementById('loc-bg-enable');
  if(bgBtn){
    bgBtn.style.display = (locBgSupported() && live && !locBgRunning) ? '' : 'none';
    bgBtn.disabled = locBgBusy || !locSharing;
    bgBtn.textContent = locBg.backgroundPermission ? 'Enable background' : 'Enable background (Allow all the time)';
  }
}
function refreshLocPermission(){
  var P = window.FamilyHubPermissions;
  if(!P || !P.checkLocationPermission) return;
  P.checkLocationPermission().then(function(state){
    if(state==='granted' || state==='denied') locPermission=state;
    else if(locPermission==='unknown') locPermission=state||'unknown';
    var el=document.getElementById('loc-perm'); if(el) el.textContent=locPermLabel();
  });
}
function locationErrText(err){
  var P = window.FamilyHubPermissions;
  if(P && P.locationErrorText) return P.locationErrorText(err);
  return 'Could not get location. Check phone location permission and GPS.';
}
function clearSavedLocationShare(){ try { localStorage.removeItem('fh_loc_share'); localStorage.removeItem('fh_loc_bg'); } catch(e){} }
function savedLocationShareWanted(){ try { return localStorage.getItem('fh_loc_share')==='1'; } catch(e){ return false; } }
function savedBackgroundWanted(){ try { return localStorage.getItem('fh_loc_bg')==='1'; } catch(e){ return false; } }
function stopLocTimer(){ if(locShareTimer){ clearInterval(locShareTimer); locShareTimer=null; } }
function startLocTimer(){
  stopLocTimer();
  if(locBgRunning) return;
  locShareTimer = setInterval(function(){ pushLocationOnce({ silent:true }); }, 5 * 60 * 1000);
}
function applyNativeLocationStatus(st){
  if(!st || (st.error && !('running' in st))) return st;
  locBg = Object.assign({}, locBg, st);
  if(st.running){
    locBgRunning = true;
    locSharing = true;
    locPermission = 'granted';
    locStatus = 'on';
    try { localStorage.setItem('fh_loc_share','1'); localStorage.setItem('fh_loc_bg','1'); } catch(e){}
    stopLocTimer();
    locMsg = st.lastError
      ? ('Sharing ON in the background. Last sync issue: '+st.lastError)
      : (st.lastUpdate ? ('Sharing ON in the background. Last update '+fmtLocAge(st.lastUpdate)+'.') : 'Sharing ON in the background. Waiting for first update...');
  } else {
    locBgRunning = false;
    if(st.userStopped){
      locSharing = false; locStatus = 'off';
      clearSavedLocationShare();
      stopLocTimer();
      locMsg = st.pendingClear
        ? 'Location sharing stopped from the notification, but the TV map could not be cleared yet: '+(st.lastError||'network error')+'. Tap Stop sharing when online.'
        : 'Location sharing stopped from the notification.';
      if(st.pendingClear && live && FB && FB.clearLocation) FB.clearLocation().catch(function(){});
    } else if(st.lastError && locSharing){
      locMsg = 'Sharing while app is open. Background issue: '+st.lastError;
    }
  }
  applyLocPermissionDom();
  return st;
}
function syncNativeLocationStatus(){
  var P=window.FamilyHubPermissions;
  if(!P || !P.backgroundSupported || !P.backgroundSupported() || !P.locationStatus) return Promise.resolve(null);
  return P.locationStatus().then(function(st){
    applyNativeLocationStatus(st);
    if(st && st.pendingClear && !st.running && P.stopBackgroundLocation){
      return P.stopBackgroundLocation().then(function(st2){ return applyNativeLocationStatus(st2); });
    }
    return st;
  }).catch(function(){ return null; });
}
function startBackgroundFlow(opts){
  opts=opts||{};
  var P=window.FamilyHubPermissions;
  if(!P || !P.backgroundSupported || !P.backgroundSupported()) return Promise.resolve({started:false, reason:'unsupported'});
  if(!live || !FB || !FB.nativeLocationConfig) return Promise.resolve({started:false, reason:'live'});
  var cfg=FB.nativeLocationConfig();
  if(!cfg) return Promise.resolve({started:false, reason:'config'});
  if(locBgBusy) return Promise.resolve(null);
  locBgBusy=true;
  applyLocPermissionDom();
  return P.startBackgroundLocation(cfg).then(function(res){
    locBgBusy=false;
    if(res) locBg = Object.assign({}, locBg, res);
    if(res && res.started){
      try { localStorage.setItem('fh_loc_bg','1'); localStorage.setItem('fh_loc_share','1'); } catch(e){}
      locSharing=true;
      locStatus='on';
      applyNativeLocationStatus(Object.assign({}, locBg, res, {running:true}));
      locMsg='Sharing ON in the background. Updates every 5 minutes, even when the app is closed. Android shows a notification with a Stop sharing button.';
      if(!opts.quiet) toast('Background location sharing on');
      if(tab==='family') render();
      return res;
    }
    var reason=(res && res.reason) || 'error';
    locBgRunning=false;
    if(reason==='background-permission' || reason==='foreground-permission'){
      locMsg = reason==='foreground-permission'
        ? 'Allow location permission first, then try Enable background again.'
        : 'Sharing while app is open. Tap Enable background and choose "Allow all the time" so it keeps updating after you close the app.';
    } else if(reason==='start-failed'){
      locMsg = 'Could not start background sharing: '+((res && res.error)||'Android blocked the service')+'. Sharing continues while app is open.';
    } else if(reason==='config' || reason==='live' || reason==='role'){
      locMsg = 'Background sharing needs a live parent or kid sign-in on this phone. Sharing continues while app is open.';
    } else {
      locMsg = 'Background sharing is not ready. Sharing continues while app is open.';
    }
    applyLocPermissionDom();
    if(tab==='family') render();
    return res || {started:false, reason:reason};
  }).catch(function(err){
    locBgBusy=false;
    locMsg='Could not start background sharing: '+((err && err.message)||'unknown error')+'. Sharing continues while app is open.';
    applyLocPermissionDom();
    if(tab==='family') render();
    return {started:false, reason:'error'};
  });
}
function enableBackgroundLocation(){
  var P=window.FamilyHubPermissions;
  if(!locBgSupported()){ toast('Background sharing works in the installed phone app after updating to v1.2.2 or newer.'); return; }
  if(!live){ toast('Background sharing needs the live family sign-in.'); return; }
  if(!locSharing){ toast('Tap Start sharing first, then Enable background.'); return; }
  if(locBgBusy) return;
  locBgBusy=true;
  applyLocPermissionDom();
  P.locationStatus().then(function(st){
    applyNativeLocationStatus(st);
    if(st && st.backgroundPermission){
      locBgBusy=false;
      return startBackgroundFlow();
    }
    return P.requestBackgroundLocation().then(function(res){
      locBgBusy=false;
      if(res && res.granted) return startBackgroundFlow();
      if(res && res.opened){
        locMsg='In Android settings choose Permissions > Location > Allow all the time, then come back to Family Hub. Sharing stays on while the app is open meanwhile.';
        applyLocPermissionDom();
        if(tab==='family') render();
        P.onReturn(function(){
          syncNativeLocationStatus().then(function(st2){
            if(st2 && st2.backgroundPermission && locSharing) startBackgroundFlow();
            else if(locSharing){
              locMsg='Background location is still set to "While using the app". Choose "Allow all the time" to keep sharing when the app is closed.';
              applyLocPermissionDom();
              if(tab==='family') render();
            }
          });
        });
        return null;
      }
      locMsg='Background location permission was not allowed. Sharing stays on while the app is open.';
      applyLocPermissionDom();
      if(tab==='family') render();
      return null;
    });
  }).catch(function(){
    locBgBusy=false;
    applyLocPermissionDom();
  });
}
function saveLocationPos(pos){
  var c = pos.coords || {};
  var payload = { lat:c.latitude, lon:c.longitude, accuracy:c.accuracy||0, sharing:true, name: (myName ? myName() : 'Family') };
  if(live && FB && FB.saveLocation){
    return FB.saveLocation(payload).catch(function(err){ console.warn('loc save failed', err); });
  }
  try { localStorage.setItem('fh_loc_demo', JSON.stringify(payload)); } catch(e){}
  return Promise.resolve();
}
function startLocationSharing(){
  if(!navigator.geolocation){
    locStatus='unavailable'; locMsg='Location is not available on this device.';
    toast(locMsg); if(tab==='family') render(); return;
  }
  if(locBusy) return;
  locBusy = true;
  locStatus = 'asking';
  locMsg = 'Waiting for Android location permission...';
  if(tab==='family') render();
  navigator.geolocation.getCurrentPosition(function(pos){
    locBusy = false;
    locSharing = true;
    locPermission = 'granted';
    try { localStorage.setItem('fh_loc_share','1'); } catch(e){}
    saveLocationPos(pos);
    locStatus = 'on';
    locMsg = 'Sharing ON. Updated just now.';
    startLocTimer();
    toast('Location sharing on');
    if(tab==='family') render();
    if(locBgSupported() && live && FB && FB.nativeLocationConfig && FB.nativeLocationConfig()){
      startBackgroundFlow({ quiet:true });
    }
  }, function(err){
    console.warn('location error', err);
    locBusy = false;
    locSharing = false;
    clearSavedLocationShare();
    if(err && err.code === 1) locPermission = 'denied';
    locStatus = (err && err.code === 1) ? 'denied' : (err && err.code === 2 ? 'gps-off' : 'error');
    locMsg = locationErrText(err);
    toast(locMsg);
    refreshLocPermission();
    if(tab==='family') render();
  }, { enableHighAccuracy:true, timeout:15000, maximumAge:60000 });
}
function stopLocationSharing(){
  locSharing = false; locBusy = false; locStatus = 'off'; locMsg = ''; locBgRunning = false;
  clearSavedLocationShare();
  stopLocTimer();
  var P=window.FamilyHubPermissions;
  if(P && P.backgroundSupported && P.backgroundSupported() && P.stopBackgroundLocation){
    P.stopBackgroundLocation().then(function(res){
      if(res && res.clearFailed){
        locMsg='Stopped on this phone, but the TV map could not be cleared: '+(res.error||'network error')+'. Tap Stop sharing again when online.';
        applyLocPermissionDom();
        if(tab==='family') render();
      }
      syncNativeLocationStatus();
    }).catch(function(){});
  }
  if(live && FB && FB.clearLocation) FB.clearLocation().catch(function(){});
  syncNativeLocationStatus();
  toast('Location sharing off');
  if(tab==='family') render();
}
function pushLocationOnce(opts){
  opts = opts || {};
  if(!navigator.geolocation) return;
  if(!locSharing && !locBgRunning){ if(!opts.silent) toast('Start sharing first'); return; }
  locBusy = true;
  if(!opts.silent && tab==='family'){ locMsg='Locating...'; applyLocPermissionDom(); }
  navigator.geolocation.getCurrentPosition(function(pos){
    locBusy = false;
    locSharing = true;
    locPermission = 'granted';
    locStatus = 'on';
    locMsg = locBgRunning ? ('Sharing ON in the background. Updated ' + new Date().toLocaleTimeString() + ' just now.')
      : ('Sharing ON. Updated ' + new Date().toLocaleTimeString() + '.');
    saveLocationPos(pos);
    if(tab==='family') render();
    if(!opts.silent) toast('Location updated');
  }, function(err){
    console.warn('location error', err);
    locBusy = false;
    var txt = locationErrText(err);
    if(err && err.code === 1){
      locSharing = false; locStatus = 'denied'; locPermission = 'denied'; locBgRunning = false;
      clearSavedLocationShare(); stopLocTimer();
      var P=window.FamilyHubPermissions;
      if(P && P.backgroundSupported && P.backgroundSupported() && P.stopBackgroundLocation) P.stopBackgroundLocation().catch(function(){});
    } else if(err && err.code === 2){
      locStatus = 'gps-off';
    } else {
      locStatus = 'error';
    }
    locMsg = txt;
    refreshLocPermission();
    if(tab==='family') render();
    if(!opts.silent) toast(txt);
  }, { enableHighAccuracy:true, timeout:15000, maximumAge:60000 });
}
function restoreLocationSharing(){
  var on = savedLocationShareWanted();
  var bgOn = savedBackgroundWanted();
  var P = window.FamilyHubPermissions;
  if(!on && !bgOn){ syncNativeLocationStatus(); return; }
  if(locBgSupported() && P.locationStatus){
    P.locationStatus().then(function(st){
      applyNativeLocationStatus(st);
      if(st && st.running){ if(tab==='family') render(); return; }
      if(st && st.userStopped){ if(tab==='family') render(); return; }
      if(bgOn && live && FB && FB.nativeLocationConfig && FB.nativeLocationConfig()){
        return startBackgroundFlow({ quiet:true }).then(function(res){
          if(res && res.started){ if(tab==='family') render(); return; }
          if(!locSharing && on){
            locSharing=true; locStatus='waiting';
            locMsg='Sharing while app is open. Tap Enable background and choose "Allow all the time" to keep sharing when closed.';
            startLocTimer(); pushLocationOnce({ silent:true });
          }
          if(tab==='family') render();
        });
      }
      if(on && !locSharing){
        locSharing=true; locStatus='waiting'; locMsg='Restoring location sharing...';
        startLocTimer(); pushLocationOnce({ silent:true });
      }
      if(tab==='family') render();
    }).catch(function(){
      if(on && !locSharing){
        locSharing=true; locStatus='waiting'; locMsg='Restoring location sharing...';
        startLocTimer(); pushLocationOnce({ silent:true });
      }
    });
    return;
  }
  if(on && !locSharing){
    locSharing = true;
    locStatus = 'waiting';
    locMsg = 'Restoring location sharing...';
    startLocTimer();
    pushLocationOnce({ silent:true });
  }
}

function detectTz(){
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch(e){ return ''; }
}
function notifySettings(){ return FH.normalizeNotificationSettings(state && state.notifications); }
function notifyCard(){
  var n = notifySettings();
  var N = window.FamilyHubNotify;
  var native = !!(N && N.supported && N.supported());
  var st = (N && N.status) ? N.status() : { native:native, permission:'unknown', hasToken:false, registered:false };
  var detected = detectTz();
  var tz = n.timezone || detected || 'America/Chicago';
  var modes = [['instant','Instant'],['digest','Daily digest'],['off','Off']];
  var rows = FH.NOTIFY_EVENTS.map(function(ev){
    return '<div class="row" style="align-items:center;margin:6px 0"><div class="grow"><strong>'+esc(ev.label)+'</strong>'+
      '<div class="meta">'+esc(ev.audience)+'</div></div>'+
      '<select data-nt-event="'+ev.key+'" style="max-width:132px">'+
      modes.map(function(m){
        return '<option value="'+m[0]+'"'+(n.events[ev.key]===m[0]?' selected':'')+'>'+m[1]+'</option>';
      }).join('')+'</select></div>';
  }).join('');
  var statusTxt = (N && N.statusText) ? N.statusText(st)
    : (native ? 'Allow notifications on this phone to receive pushes.' : 'Not in the phone app - pushes open in the installed Family Hub / Chore Stars apps. Settings still save for all phones.');
  var permTxt = st.permission==='granted' ? 'Granted' : (st.permission==='denied' ? 'Blocked' : 'Not granted yet');
  var permButtons = native
    ? '<div class="chips" style="margin-top:10px">'+
      (st.permission!=='granted' ? '<button class="btn btn-accent" id="nt-allow">Allow notifications</button>' : '')+
      '<button class="btn btn-soft" id="nt-open-settings">Open notification settings</button>'+
      '</div>'
    : '';
  return '<div class="card" id="notify-card"><div class="title">🔔 Push notifications</div>'+
    '<div class="meta">Stars only, never dollar values. Parents get chore/reward requests; Clara gets approvals and chore reminders. '+
    'Quiet hours hold instant pushes; daily digest sends at the digest time.</div>'+
    '<label><input type="checkbox" id="nt-enabled" '+(n.enabled?'checked':'')+'> Notifications on</label>'+
    rows+
    '<div class="grid2"><div><label>Quiet hours start</label><input type="time" id="nt-q-start" value="'+esc(n.quietHours.start)+'"></div>'+
    '<div><label>Quiet hours end</label><input type="time" id="nt-q-end" value="'+esc(n.quietHours.end)+'"></div></div>'+
    '<label><input type="checkbox" id="nt-q-enabled" '+(n.quietHours.enabled?'checked':'')+'> Hold pushes during quiet hours</label>'+
    '<div class="grid2"><div><label>Daily digest time</label><input type="time" id="nt-digest" value="'+esc(n.digestTime)+'"></div>'+
    '<div><label>Chore reminder (minutes before due)</label><input type="number" id="nt-remind" min="0" max="180" value="'+n.reminders.minutesBefore+'"></div></div>'+
    '<label>Timezone (IANA name)</label><input id="nt-tz" value="'+esc(tz)+'">'+
    '<div class="meta">This phone\'s timezone: '+esc(detected||'unknown')+'.</div>'+
    (native ? '<div class="meta" id="nt-perm" style="margin-top:8px">Notifications permission: <strong>'+esc(permTxt)+'</strong></div>' : '')+
    '<div class="chips" style="margin-top:10px">'+
    '<button class="btn btn-accent" id="nt-save">Save notifications</button>'+
    '<button class="btn btn-soft" id="nt-test">Send test push</button>'+
    '</div>'+ permButtons +
    '<div class="meta" id="nt-status" style="margin-top:8px">'+esc(statusTxt)+'</div></div>';
}
function wireNotifications(){
  var saveBtn=document.getElementById('nt-save');
  if(!saveBtn) return;
  saveBtn.onclick=function(){
    var cur=notifySettings();
    var next={
      enabled: document.getElementById('nt-enabled').checked,
      events: {},
      quietHours: {
        enabled: document.getElementById('nt-q-enabled').checked,
        start: document.getElementById('nt-q-start').value || cur.quietHours.start,
        end: document.getElementById('nt-q-end').value || cur.quietHours.end
      },
      digestTime: document.getElementById('nt-digest').value || cur.digestTime,
      reminders: { minutesBefore: Number(document.getElementById('nt-remind').value) },
      timezone: (document.getElementById('nt-tz').value || detectTz() || '').trim()
    };
    FH.NOTIFY_EVENTS.forEach(function(ev){
      var sel=document.querySelector('[data-nt-event="'+ev.key+'"]');
      next.events[ev.key]=sel?sel.value:cur.events[ev.key];
    });
    next=FH.normalizeNotificationSettings(next);
    if(live){
      FB.saveNotifications(next).then(function(){ toast('Notification settings saved 🔔'); }).catch(liveFail);
      return;
    }
    state.notifications=next;
    toast('Notification settings saved 🔔');
    save();
  };
  var testBtn=document.getElementById('nt-test');
  if(testBtn) testBtn.onclick=function(){
    if(!live){
      var isNative = !!(window.FamilyHubNotify && window.FamilyHubNotify.supported && window.FamilyHubNotify.supported());
      toast(isNative ? 'Test pushes send from the live worker' : 'Push notifications work in the installed phone apps');
      return;
    }
    testBtn.disabled=true;
    FB.notify('test',{}).then(function(r){
      testBtn.disabled=false;
      if(r && r.ok){
        if(r.sent) toast('Test push sent to this phone 🔔');
        else if(r.failed) toast('Push failed to deliver to '+r.failed+' phone'+(r.failed===1?'':'s')+'. Check notifications are allowed on this phone.');
        else toast('Worker reached - no registered phone tokens for your role yet');
      } else {
        toast((r && r.error) || 'Notifications worker is not set up yet');
      }
    }).catch(function(){ testBtn.disabled=false; toast('Could not reach notifications worker'); });
  };
  var allowBtn=document.getElementById('nt-allow');
  if(allowBtn) allowBtn.onclick=function(){
    if(!live){ toast('Notifications work in the installed phone app'); return; }
    var N=window.FamilyHubNotify;
    if(!N || !N.requestPermission){ toast('Allow notifications in Android Settings for this app'); return; }
    allowBtn.disabled=true;
    N.requestPermission().then(function(st){
      applyNotifyStatusDom(st);
      if(st.permission==='granted'){
        toast(st.hasToken ? 'Notifications allowed 🔔' : 'Notifications allowed - registering this phone...');
      } else {
        toast('Notifications are still blocked. Tap Open notification settings to allow them.');
      }
      if(tab==='family') render();
    });
  };
  var openBtn=document.getElementById('nt-open-settings');
  if(openBtn) openBtn.onclick=function(){
    var P=window.FamilyHubPermissions;
    if(P && P.openNotificationSettings){
      P.openNotificationSettings().then(function(ok){
        if(!ok){ toast('Open Android Settings > Apps > Family Hub > Notifications'); return; }
        P.onReturn(function(){ refreshNotifyStatusDom(); if(tab==='family') render(); });
      });
    }
  };
}

function setBgPreview(background, el){
  var bgpv = el || document.getElementById('bg-preview');
  if(!bgpv) return;
  var css = FH.backgroundCss ? FH.backgroundCss(background, {}) : (background && background.value) || '';
  bgpv.style.background = css;
}

function viewFamily(){
  var t=state.theme;
  var sug=FH.suggestPresetKey?FH.suggestPresetKey():null;
  var signedIn = live ? '<div class="card"><div class="title">🔑 '+esc(myName())+'</div>'+
    '<div class="meta">'+esc((liveUser&&liveUser.email)||'')+' - live sync - role: '+esc((liveMember&&liveMember.role)||'parent')+'</div>'+
    '<button class="btn btn-soft" id="sign-out" style="margin-top:10px">Sign out</button></div>' : '';
  app.innerHTML='<h1>Family</h1><p class="sub">Two parents, both full control. Clara is the kid. TV is display-only.</p>'+
   signedIn+
   '<div class="card"><div class="title">App updates</div><div class="meta">Web changes update automatically when you reopen the app. '+
   'Native app updates show an Update available banner and install with one tap.</div>'+
   '<button class="btn btn-soft" id="check-updates" style="margin-top:10px">Check for updates</button></div>'+
   notifyCard()+
   '<div class="card" id="loc-card"><div class="title">Phone location sharing (TV map)</div>'+
   '<div class="meta">'+esc(locHelpText())+'</div>'+
   '<div class="row" style="margin-top:10px"><span class="pill" id="loc-pill">'+esc(locPillText())+'</span></div>'+
   '<div class="meta" style="margin-top:8px">Location permission: <strong id="loc-perm">'+esc(locPermLabel())+'</strong></div>'+
   '<div class="meta" style="margin-top:6px">Background sharing: <strong id="loc-bg-status">'+esc(locBgLabel())+'</strong></div>'+
   '<div class="meta" id="loc-status" style="margin-top:6px">'+esc(locMsg || locHelpText())+'</div>'+
   '<div class="chips" style="margin-top:10px">'+
   '<button class="btn '+(locSharing?'btn-soft':'btn-accent')+'" id="loc-share-start">Start sharing</button>'+
   '<button class="btn btn-soft" id="loc-share-stop">Stop sharing</button>'+
   '<button class="btn btn-accent" id="loc-bg-enable">Enable background</button>'+
   '<button class="btn btn-soft" id="loc-share-now">Update now</button>'+
   '<button class="btn btn-soft" id="loc-open-settings">Location settings</button>'+
   '</div></div>'+
   state.members.map(function(m){
     return '<div class="card"><div class="row"><div class="chip">'+esc(m.avatar)+'</div><div class="grow">'+
     '<div class="title">'+esc(m.name)+'</div><div class="meta">Role: '+esc(m.role)+'</div></div>'+
     (!live && m.role==='parent'?'<button class="btn '+(me===m.id?'btn-accent':'btn-soft')+' btn-sm" data-me="'+esc(m.id)+'">'+
       (me===m.id?'You':'Switch (demo)')+'</button>':
       (live && me===m.id?'<span class="pill">You</span>':''))+'</div></div>';
   }).join('')+
   (!live?'<div class="card"><div class="meta">Real setup: each parent signs in with their own email in Firebase Auth. '+
   'Invite the second parent by adding their email to the family members in Firestore (see firebase/DATA-MODEL.md). '+
   'Never share the family code in screenshots.</div></div>':'')+
   (live && state.chores.length===0 && state.rewards.length===0 ?
     '<div class="card"><div class="title">Empty family?</div><div class="meta">Load the starter chores, rewards and theme into Firestore.</div>'+
     '<button class="btn btn-accent" id="seed-family" style="margin-top:10px">Load starter data</button></div>' : '')+
   '<h2>🎨 Theme & background</h2><p class="sub">Change it here and it changes everywhere: parent app, Clara app, and TV hub.</p>'+
   '<div class="presetgrid">'+Object.keys(FH.THEME_PRESETS).map(function(k){
     var p=FH.THEME_PRESETS[k];
     var cls=k===sug?' preset sel':' preset';
     return '<div class="'+cls+'" data-preset="'+k+'" style="background:'+p.background.value+';color:'+p.ink+'">'+
       esc(p.name)+'</div>';
   }).join('')+'</div>'+
   '<div class="card"><div class="title">Background preview</div>'+
   '<div id="bg-preview" class="bg-preview"></div>'+
   '<div class="meta">This is the current background. Press Apply everywhere to change it.</div></div>'+
   '<div class="card"><label>Custom background image URL</label>'+
   '<input id="bg-url" placeholder="https://.../family-photo.jpg" value="'+
     (t.background&&t.background.type==='image'?esc(t.background.value):'')+'">'+
   '<label>...or pick a photo from this phone</label><input id="bg-file" type="file" accept="image/*">'+
   '<label>Background softness (white overlay 0-80%)</label>'+
   '<input id="bg-overlay" type="range" min="0" max="80" value="'+Math.round(((t.background||{}).overlay||0)*100)+'">'+
   '<div class="grid2"><div><label>Accent color</label><input id="c-accent" type="color" value="'+esc(t.accent)+'"></div>'+
   '<div><label>Text color</label><input id="c-ink" type="color" value="'+esc(t.ink)+'"></div>'+
   '<div><label>Card color</label><input id="c-card" type="color" value="'+esc(t.card)+'"></div>'+
   '<div><label>Icon chip color</label><input id="c-chip" type="color" value="'+esc(t.chip)+'"></div></div>'+
   '<button class="btn btn-accent" id="theme-apply">Apply everywhere</button> '+
   (!live?'<button class="btn btn-soft" id="theme-reset">Reset demo data</button>':'')+
   '<div class="meta" style="margin-top:10px">Photo tip: in live mode, pick a photo and it will be uploaded through the media worker (set MEDIA_WORKER_URL after deploying it). You can also paste any https image URL. '+
   'In demo mode, picked photos stay on this device.</div></div>';
  setBgPreview(t.background);

  if(live){
    var so=document.getElementById('sign-out'); if(so) so.onclick=signOutNow;
    var sf=document.getElementById('seed-family'); if(sf) sf.onclick=function(){
      FB.seedFamily().then(function(){ toast('Starter data loaded'); }).catch(liveFail);
    };
  } else {
    app.querySelectorAll('[data-me]').forEach(function(b){ b.onclick=function(){me=b.dataset.me;toast('Now acting as '+(FH.memberById(state,me)||{}).name);render();}; });
  }

  var pendingBackground = null;
  function currentPreviewBg(){
    var url=document.getElementById('bg-url').value.trim();
    var overlay=Number(document.getElementById('bg-overlay').value)/100;
    var bg = pendingBackground ? { type: pendingBackground.type, value: pendingBackground.value, overlay: overlay }
      : (url ? { type:'image', value:url, overlay:overlay } : Object.assign({}, (state.theme.background||{type:'gradient', value:state.theme.background?state.theme.background.value:('linear-gradient(160deg,'+state.theme.bg+','+state.theme.bg2+')')}), { overlay: overlay }));
    return bg;
  }
  function refreshPreview(){ setBgPreview(currentPreviewBg()); }

  app.querySelectorAll('[data-preset]').forEach(function(el){ el.onclick=function(){
    var preset=JSON.parse(JSON.stringify(FH.THEME_PRESETS[el.dataset.preset]));
    pendingBackground = preset.background || null;
    document.getElementById('bg-url').value = (preset.background && preset.background.type==='image') ? preset.background.value : '';
    document.getElementById('bg-overlay').value = Math.round(((preset.background||{}).overlay||0)*100);
    document.getElementById('c-accent').value = preset.accent;
    document.getElementById('c-ink').value = preset.ink;
    document.getElementById('c-card').value = preset.card;
    document.getElementById('c-chip').value = preset.chip;
    refreshPreview();
  }; });
  document.getElementById('bg-url').oninput=function(){ pendingBackground=null; refreshPreview(); };
  document.getElementById('bg-overlay').oninput=refreshPreview;
  document.getElementById('bg-file').onchange=function(e){
    var f=e.target.files && e.target.files[0]; if(!f)return;
    toast('Preparing photo...');
    resizeImageFile(f, 1600, 1600, 0.84).then(function(blob){
      if(live){
        if(!FB || !FB.uploadMedia){ throw new Error('Set MEDIA_WORKER_URL and deploy media-worker to upload photos in live mode.'); }
        return FB.uploadMedia(blob, 'backgrounds').then(function(url){
          pendingBackground = { type:'image', value:url, overlay:Number(document.getElementById('bg-overlay').value)/100 };
          document.getElementById('bg-url').value = url;
          refreshPreview();
          toast('Photo uploaded - tap Apply everywhere');
        });
      }
      return new Promise(function(resolve, reject){
        var r=new FileReader(); r.onerror=function(){ reject(new Error('Could not read photo')); };
        r.onload=function(){ pendingBackground={ type:'image', value:String(r.result||''), overlay:Number(document.getElementById('bg-overlay').value)/100 }; refreshPreview(); toast('Photo picked - tap Apply everywhere'); resolve(); };
        r.readAsDataURL(blob);
      });
    }).catch(function(err){ liveFail(err); }).finally(function(){ e.target.value=''; });
  };

  document.getElementById('theme-apply').onclick=function(){
    if(!live && !FH.canEditTheme(state,me)){toast('Only a parent can change theme');return;}
    var url=document.getElementById('bg-url').value.trim();
    var theme=JSON.parse(JSON.stringify(state.theme));
    if(!theme.background) theme.background={type:'gradient',value:'linear-gradient(160deg,'+theme.bg+','+theme.bg2+')',overlay:0};
    if(pendingBackground && pendingBackground.type==='image') theme.background={type:'image', value:pendingBackground.value, overlay:0};
    else if(url) theme.background={type:'image',value:url,overlay:0};
    else if(pendingBackground && pendingBackground.type==='gradient') theme.background={type:'gradient', value:pendingBackground.value, overlay:0};
    theme.background.overlay=Number(document.getElementById('bg-overlay').value)/100;
    theme.accent=document.getElementById('c-accent').value;
    theme.ink=document.getElementById('c-ink').value;
    theme.card=document.getElementById('c-card').value;
    theme.chip=document.getElementById('c-chip').value;
    if(live){
      FB.saveTheme(theme).then(function(){ toast('Theme applied everywhere ✓'); }).catch(liveFail);
      return;
    }
    state.theme=theme;
    toast('Theme applied everywhere ✓'); save(); };
  wireNotifications();
  var ls=document.getElementById('loc-share-start'); if(ls) ls.onclick=startLocationSharing;
  var lx=document.getElementById('loc-share-stop'); if(lx) lx.onclick=stopLocationSharing;
  var lb=document.getElementById('loc-bg-enable'); if(lb) lb.onclick=enableBackgroundLocation;
  var ln=document.getElementById('loc-share-now'); if(ln) ln.onclick=function(){ pushLocationOnce(); };
  var lo=document.getElementById('loc-open-settings'); if(lo) lo.onclick=function(){
    var P=window.FamilyHubPermissions;
    if(!P){ toast('Open Android Settings > Location to allow location for Family Hub'); return; }
    var open = locStatus==='denied' ? P.openAppSettings() : P.openLocationSettings();
    open.then(function(ok){
      if(!ok){ toast('Open Android Settings > Location to allow location for Family Hub'); return; }
      P.onReturn(function(){ refreshLocPermission(); if(tab==='family') render(); });
    });
  };
  refreshLocPermission();
  applyLocPermissionDom();
  syncNativeLocationStatus();
  refreshNotifyStatusDom();
  var resetBtn=document.getElementById('theme-reset');
  if(resetBtn) resetBtn.onclick=function(){ state=FH.resetDemo(); FH.saveState(state); toast('Demo reset'); render(); };
  var checkBtn=document.getElementById('check-updates');
  if(checkBtn) checkBtn.onclick=function(){
    var U=window.FamilyHubUpdater;
    if(!U){ toast('Updater not loaded'); return; }
    checkBtn.disabled=true;
    U.checkNow().then(function(r){
      checkBtn.disabled=false;
      if(r.status==='update') toast('Update available - tap Update now');
      else if(r.status==='current') toast('App is up to date'+(r.versionName?' (v'+r.versionName+')':''));
      else toast('Web changes update automatically');
    }).catch(function(){
      checkBtn.disabled=false;
      toast('Could not check for updates - check your connection');
    });
  };
}

function closeModal(){ modal=null; var m=document.getElementById('modal-root'); if(m) m.innerHTML=''; }
function openModal(html){
  var root=document.getElementById('modal-root');
  if(!root){ root=document.createElement('div'); root.id='modal-root'; document.body.appendChild(root); }
  root.innerHTML = '<div class="modal-backdrop" id="modal-backdrop"><div class="modal" role="dialog">'+html+'</div></div>';
  var back=document.getElementById('modal-backdrop');
  back.onclick=function(e){ if(e.target===back) closeModal(); };
}

function renderModal(){
  var root=document.getElementById('modal-root');
  if(!modal){ if(root) root.innerHTML=''; return; }
  if(modal.kind==='timer') return renderTimerModal();
  if(modal.kind==='chore') return renderChoreModal();
  if(modal.kind==='reward') return renderRewardModal();
  if(modal.kind==='shopping') return renderShoppingModal();
  if(modal.kind==='pantry') return renderPantryModal();
  if(root) root.innerHTML='';
}

function toLocalInputValue(iso){
  var d = iso ? new Date(iso) : new Date(Date.now()+86400000);
  if(!isFinite(d.getTime())) d = new Date(Date.now()+86400000);
  var pad=function(n){ return (n<10?'0':'')+n; };
  return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'T'+pad(d.getHours())+':'+pad(d.getMinutes());
}
function fromLocalInputValue(v){
  var d = new Date(v);
  if(!isFinite(d.getTime())) return null;
  return d.toISOString();
}

function renderTimerModal(){
  var t = (state.timers||[]).find(function(x){ return x.id===modal.id; }) || null;
  var icon = t ? t.icon : '⏳';
  openModal('<div class="row"><h2 class="grow">'+(t?'Edit countdown':'New countdown')+'</h2><button class="modal-close" id="modal-x">×</button></div>'+
    '<label>Title</label><input id="tm-title" maxlength="60" placeholder="Birthday, trip, school event..." value="'+esc(t?t.title:'')+'">'+
    '<label>Icon</label>'+iconPickerHtml(FH.TIMER_ICONS, icon, 'tm-icons')+
    '<label>Date and time</label><input id="tm-when" type="datetime-local" value="'+esc(toLocalInputValue(t&&t.targetAt))+'">'+
    '<div class="chips"><button class="btn btn-accent" id="tm-save">'+(t?'Save':'Add countdown')+'</button>'+
    (t?'<button class="btn btn-soft" id="tm-del">Delete</button>':'')+
    '<button class="btn btn-soft" id="tm-cancel">Cancel</button></div>');
  wireIconPicker('tm-icons', function(v){ icon=v; });
  document.getElementById('modal-x').onclick=closeModal;
  document.getElementById('tm-cancel').onclick=closeModal;
  document.getElementById('tm-save').onclick=function(){
    var title=document.getElementById('tm-title').value;
    var when=fromLocalInputValue(document.getElementById('tm-when').value);
    if(!String(title||'').trim()){ toast('Name the countdown'); return; }
    if(!when){ toast('Pick a valid date and time'); return; }
    var next = (state.timers||[]).slice();
    if(t){
      var r=FH.updateTimer({timers:next}, t.id, {title:title, icon:icon, targetAt:when}, Date.now());
      if(!r.ok){ toast(r.error); return; }
    } else {
      var ar=FH.addTimer({timers:next}, {title:title, icon:icon, targetAt:when}, Date.now());
      if(!ar.ok){ toast(ar.error); return; }
    }
    closeModal();
    saveTimersList(next, t?'Countdown saved':'Countdown added');
  };
  var del=document.getElementById('tm-del');
  if(del) del.onclick=function(){
    if(!confirm('Delete this countdown?')) return;
    var box={ timers: (state.timers||[]).slice() };
    FH.deleteTimer(box, t.id);
    closeModal();
    saveTimersList(box.timers,'Countdown deleted');
  };
}

function renderChoreModal(){
  var c = (state.chores||[]).find(function(x){ return x.id===modal.id; }) || null;
  var icon = c ? (c.icon||'🧹') : '🧹';
  openModal('<div class="row"><h2 class="grow">'+(c?'Edit chore':'New chore')+'</h2><button class="modal-close" id="modal-x">×</button></div>'+
    '<label>Chore name</label><input id="ch-title" maxlength="80" placeholder="Feed the cat" value="'+esc(c?c.title:'')+'">'+
    '<label>Icon</label>'+iconPickerHtml(FH.CHORE_ICONS, icon, 'ch-icons')+
    '<div class="grid2"><div><label>Stars (up to)</label><input id="ch-stars" type="number" min="1" max="20" value="'+(c?c.stars:3)+'"></div>'+
    '<div><label>Due by</label><input id="ch-due" value="'+esc(c?c.dueTime:'7:00 PM')+'"></div></div>'+
    '<label>Schedule</label><input id="ch-sched" value="'+esc(c?c.schedule:'Every day')+'">'+
    '<div class="chips"><button class="btn btn-accent" id="ch-save">'+(c?'Save chore':'Add chore')+'</button>'+
    (c?'<button class="btn btn-soft" id="ch-del">Delete</button>':'')+
    '<button class="btn btn-soft" id="ch-cancel">Cancel</button></div>');
  wireIconPicker('ch-icons', function(v){ icon=v; });
  document.getElementById('modal-x').onclick=closeModal;
  document.getElementById('ch-cancel').onclick=closeModal;
  document.getElementById('ch-save').onclick=function(){
    var title=document.getElementById('ch-title').value.trim();
    if(!title){ toast('Name the chore first'); return; }
    var stars=Math.max(1, Math.min(20, Math.round(Number(document.getElementById('ch-stars').value)||1)));
    var due=document.getElementById('ch-due').value.trim() || '7:00 PM';
    var sched=document.getElementById('ch-sched').value.trim() || 'Every day';
    var chore = c ? Object.assign({}, c) : { id:'chore-'+Date.now(), assignee:'clara', active:true, days:[0,1,2,3,4,5,6], addedBy:myName() };
    chore.title=title; chore.icon=icon; chore.stars=stars; chore.dueTime=due; chore.schedule=sched;
    if(!c) chore.addedBy=myName();
    closeModal();
    if(live){ FB.saveChore(chore).then(function(){ toast(c?'Chore saved':'Chore added'); }).catch(liveFail); return; }
    if(c){ var idx=state.chores.findIndex(function(x){return x.id===c.id;}); if(idx>=0) state.chores[idx]=chore; }
    else state.chores.push(chore);
    toast(c?'Chore saved':'Chore added'); save();
  };
  var del=document.getElementById('ch-del');
  if(del) del.onclick=function(){
    if(!confirm('Delete this chore?')) return;
    closeModal();
    if(live){ FB.deleteChore(c.id).catch(liveFail); return; }
    state.chores=state.chores.filter(function(x){return x.id!==c.id;}); save();
  };
}

function renderRewardModal(){
  var r = (state.rewards||[]).find(function(x){ return x.id===modal.id; }) || null;
  var icon = r ? (r.icon||'🎁') : '🎁';
  openModal('<div class="row"><h2 class="grow">'+(r?'Edit reward':'New reward')+'</h2><button class="modal-close" id="modal-x">×</button></div>'+
    '<label>Name</label><input id="rw-title" maxlength="80" placeholder="Stay up 30 min late" value="'+esc(r?r.title:'')+'">'+
    '<label>Icon</label>'+iconPickerHtml(FH.REWARD_ICONS, icon, 'rw-icons')+
    '<label>Stars</label><input id="rw-stars" type="number" min="1" max="9999" value="'+(r?r.stars:10)+'">'+
    '<div class="meta" id="rw-value"></div>'+
    '<div class="chips"><button class="btn btn-accent" id="rw-save">'+(r?'Save reward':'Add reward')+'</button>'+
    (r?'<button class="btn btn-soft" id="rw-del">Delete</button>':'')+
    '<button class="btn btn-soft" id="rw-cancel">Cancel</button></div>');
  wireIconPicker('rw-icons', function(v){ icon=v; });
  var starsIn=document.getElementById('rw-stars'), val=document.getElementById('rw-value');
  function upd(){ val.textContent='Parent-only value: about $'+FH.starValueDollars(Number(starsIn.value)||0); }
  starsIn.oninput=upd; upd();
  document.getElementById('modal-x').onclick=closeModal;
  document.getElementById('rw-cancel').onclick=closeModal;
  document.getElementById('rw-save').onclick=function(){
    var title=document.getElementById('rw-title').value.trim();
    if(!title){ toast('Name it first'); return; }
    var stars=Math.max(1, Math.round(Number(starsIn.value)||1));
    var reward = r ? Object.assign({}, r) : { id:'reward-'+Date.now(), kind:'reward', active:true };
    reward.title=title; reward.icon=icon; reward.stars=stars; reward.kind='reward'; reward.active=true;
    closeModal();
    if(live){ FB.saveReward(reward).then(function(){ toast(r?'Reward saved':'Reward added'); }).catch(liveFail); return; }
    if(r){ var idx=state.rewards.findIndex(function(x){return x.id===r.id;}); if(idx>=0) state.rewards[idx]=reward; }
    else state.rewards.push(reward);
    toast(r?'Reward saved':'Reward added'); save();
  };
  var del=document.getElementById('rw-del');
  if(del) del.onclick=function(){
    if(!confirm('Delete this reward?')) return;
    closeModal();
    if(live){ FB.deleteReward(r.id).catch(liveFail); return; }
    state.rewards=state.rewards.filter(function(x){return x.id!==r.id;}); save();
  };
}


function renderPantryModal(){
  var item = (state.pantry||[]).find(function(p){ return p.id===modal.id; }) || {};
  openModal('<div class="row"><div class="grow"><h2 style="margin:0">Edit pantry item</h2></div><button class="btn btn-soft btn-sm" id="pantry-edit-cancel">Close</button></div>'+
    '<label>Item name</label><input id="pantry-edit-name" value="'+esc(item.name||'')+'">'+
    '<div class="grid2"><div><label>Quantity</label><input id="pantry-edit-qty" value="'+esc(item.qty||'')+'"></div>'+
    '<div><label>Expires on</label><input id="pantry-edit-exp" type="date" value="'+esc(item.expiresOn||'')+'"></div></div>'+
    '<label>Category</label><input id="pantry-edit-cat" value="'+esc(item.category||'')+'">'+
    '<label>Note</label><input id="pantry-edit-note" value="'+esc(item.note||'')+'">'+
    '<div class="row" style="margin-top:12px"><button class="btn btn-accent" id="pantry-edit-save">Save</button></div>');
  document.getElementById('pantry-edit-cancel').onclick=function(){ modal=null; renderModal(); };
  document.getElementById('pantry-edit-save').onclick=function(){
    var r = FH.updatePantryItem(state, item.id, {
      name: document.getElementById('pantry-edit-name').value,
      qty: document.getElementById('pantry-edit-qty').value,
      expiresOn: document.getElementById('pantry-edit-exp').value,
      category: document.getElementById('pantry-edit-cat').value,
      note: document.getElementById('pantry-edit-note').value
    });
    if(!r.ok){ toast(r.error); return; }
    modal=null; renderModal();
    scheduleSavePantry();
    toast('Pantry item saved');
    render();
  };
}
function renderShoppingModal(){
  var items = (state.hub && state.hub.shopping) || [];
  openModal('<div class="row"><h2 class="grow">Shopping list</h2><button class="modal-close" id="modal-x">×</button></div>'+
    '<div class="meta">This list also shows on the TV shopping widget.</div>'+
    '<div id="shop-modal-list">'+items.map(function(s,i){
      return '<div class="row" style="margin:8px 0"><div class="grow title">'+esc(s)+'</div>'+
      '<button class="btn btn-soft btn-sm" data-shopm-del="'+i+'">Done</button></div>';
    }).join('')+(items.length?'':'<div class="empty-note">Nothing on the list.</div>')+'</div>'+
    '<label>Add item</label><input id="shopm-add" placeholder="Bread">'+
    '<div class="chips"><button class="btn btn-accent" id="shopm-btn">Add</button><button class="btn btn-soft" id="shopm-close">Close</button></div>');
  document.getElementById('modal-x').onclick=closeModal;
  document.getElementById('shopm-close').onclick=closeModal;
  document.getElementById('shopm-btn').onclick=function(){
    var v=document.getElementById('shopm-add').value.trim(); if(!v) return;
    updateHub(function(h){ if(!Array.isArray(h.shopping)) h.shopping=[]; h.shopping.push(v); });
    modal={kind:'shopping'}; renderModal();
  };
  document.getElementById('shopm-add').onkeydown=function(e){ if(e.key==='Enter') document.getElementById('shopm-btn').click(); };
  document.querySelectorAll('[data-shopm-del]').forEach(function(b){ b.onclick=function(){
    var i=Number(b.dataset.shopmDel);
    updateHub(function(h){ if(Array.isArray(h.shopping)) h.shopping.splice(i,1); });
    modal={kind:'shopping'}; renderModal();
  }; });
}

function monsterBase(){
  var s=document.querySelector('script[src*="shared/core.js"]');
  if (s && s.src) return s.src.replace(/shared\/core\.js/,'')+'monsters/';
  return '../shared/monsters/';
}
function loadMonsterCatalog(){
  fetch(monsterBase()+'catalog.json').then(function(r){return r.json();}).then(function(c){
    window.MONSTER_CATALOG=c;
    if(state && (liveStage==='demo'||liveStage==='ready')) render();
  }).catch(function(){});
}
loadMonsterCatalog();
if(calClient) calClient.start();
if(live){
  startLive();
} else {
  FH.onExternalChange(function(s){ state=s; render(); });
  render();
}
})();
