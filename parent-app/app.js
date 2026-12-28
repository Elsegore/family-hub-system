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
var chosenStars = {};            // submissionId -> stars picked
var liveStage = live ? 'loading' : 'demo'; // loading|signin|connecting|ready|denied|nomember|error
var liveUser = null, liveMember = null, liveError = '', seedTried = false;
var TABS = [['home','🏠','Home'],['chores','☰','Chores'],['calendar','📅','Calendar'],
  ['stars','⭐','Stars'],['rewards','🎁','Rewards'],['tv','📺','TV'],['family','👨‍👩‍👧','Family']];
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

/* Live mode: publish the TV-safe hub snapshot to Firestore state/tv so the
   Roku hub worker (/hub.json) shows theme/page/chore/stars changes within a
   minute. Debounced and de-duplicated; never includes dollar values. */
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
function daysUntil(month,day){ var now=new Date(); var y=now.getFullYear();
  var d=new Date(y,month-1,day); if(d<new Date(y,now.getMonth(),now.getDate())) d=new Date(y+1,month-1,day);
  return Math.round((d-new Date(y,now.getMonth(),now.getDate()))/86400000); }

function render(){
  if (live && liveStage !== 'ready') { renderLiveGate(); return; }
  FH.applyTheme(state.theme, document.documentElement);
  nav.innerHTML = TABS.map(function(t){
    return '<button data-tab="'+t[0]+'" class="'+(tab===t[0]?'active':'')+'"><span class="ic">'+t[1]+'</span>'+t[2]+'</button>';
  }).join('');
  nav.querySelectorAll('button').forEach(function(b){ b.onclick=function(){
    tab=b.dataset.tab; render();
    if (tab==='calendar' && calClient && calState.status!=='disabled' && calClient.isStale(60000)) calClient.refresh();
  }; });
  ({home:viewHome,chores:viewChores,calendar:viewCalendar,stars:viewStars,
    rewards:viewRewards,tv:viewTv,family:viewFamily})[tab]();
}

function renderLiveGate(){
  nav.innerHTML = '';
  FH.applyTheme(FH.THEME_PRESETS.mint, document.documentElement);
  if (liveStage === 'loading' || liveStage === 'connecting'){
    app.innerHTML = '<p class="sub">Family Hub — Parent</p><h1>Connecting…</h1>'+
      '<div class="card"><div class="title">Syncing with your family</div><div class="meta">'+
      (liveStage==='connecting'&&liveUser ? 'Signed in as '+esc(liveUser.email||'')+'. ' : '')+
      'Loading chores, stars and theme…</div></div>';
    return;
  }
  if (liveStage === 'signin'){
    app.innerHTML = '<p class="sub">Family Hub — Parent</p><h1>Sign in</h1>'+
      '<p class="sub">For TJ and Mom. Both parent accounts have full control.</p>'+
      '<div class="card"><label>Email</label><input id="li-email" type="email" autocomplete="username" placeholder="parent@example.com">'+
      '<label>Password</label><input id="li-pass" type="password" autocomplete="current-password" placeholder="••••••••">'+
      '<button class="btn btn-accent" id="li-go" style="width:100%">Sign in</button>'+
      '<div id="li-err" class="meta" style="color:var(--accent);font-weight:700"></div></div>'+
      '<div class="card"><div class="meta">Live mode is on. Use the email/password you created in Firebase Authentication. '+
      'Each account needs a parent member doc in Firestore (see README step 2).</div></div>';
    var go=function(){
      var em=document.getElementById('li-email').value.trim();
      var pw=document.getElementById('li-pass').value;
      var err=document.getElementById('li-err');
      if(!em||!pw){ err.textContent='Enter your email and password.'; return; }
      err.textContent='Signing in…';
      FB.signIn(em,pw).catch(function(e){ err.textContent=e.message||String(e); });
    };
    document.getElementById('li-go').onclick=go;
    document.getElementById('li-pass').onkeydown=function(e){ if(e.key==='Enter') go(); };
    return;
  }
  if (liveStage === 'nomember'){
    app.innerHTML = '<p class="sub">Family Hub — Parent</p><h1>Account not linked</h1>'+
      '<div class="card"><div class="title">'+esc((liveUser&&liveUser.email)||'This account')+'</div>'+
      '<div class="meta">Signed in, but no member profile was found for this account. In Firestore create '+
      '<b>families/&lt;FAMILY_ID&gt;/members/&lt;your auth UID&gt;</b> with fields name, role: "parent", avatar. '+
      'Then sign out and back in.</div>'+
      '<button class="btn btn-soft" id="gate-out" style="margin-top:12px">Sign out</button></div>';
    document.getElementById('gate-out').onclick=function(){ FB.signOut().catch(liveFail); };
    return;
  }
  if (liveStage === 'denied'){
    app.innerHTML = '<p class="sub">Family Hub — Parent</p><h1>Parent account needed</h1>'+
      '<div class="card"><div class="title">'+esc((liveMember&&liveMember.name)||(liveUser&&liveUser.email)||'This account')+'</div>'+
      '<div class="meta">This account\'s role is "'+esc((liveMember&&liveMember.role)||'unknown')+'". The Parent app is only for parent accounts. '+
      (liveMember&&liveMember.role==='kid'?'Clara should use the Clara app.':'')+'</div>'+
      '<button class="btn btn-soft" id="gate-out" style="margin-top:12px">Sign out</button></div>';
    document.getElementById('gate-out').onclick=function(){ FB.signOut().catch(liveFail); };
    return;
  }
  // error / setup problem
  app.innerHTML = '<p class="sub">Family Hub — Parent</p><h1>Can\'t connect</h1>'+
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
      var ok = ['home','chores','calendar','stars','rewards','tv','family'];
      tab = ok.indexOf(t) >= 0 ? t : 'home';
      render();
    },
    register: function(token, platform){
      return (FB && FB.registerDevice) ? FB.registerDevice(token, platform) : null;
    }
  });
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
      if(liveStage==='ready' && !notifyStarted){ notifyStarted=true; startNotify(); }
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
  seedTried = false; chosenStars = {}; tab = 'home'; tvLastJson = '';
  tvSelected = null; tvEditPage = null;
  if (tvTimer) { clearTimeout(tvTimer); tvTimer = null; }
  FB.signOut().then(function(){ liveStage='signin'; state=null; render(); }).catch(liveFail);
}

function approvalCard(s){
  var picked = chosenStars[s.id]!=null ? chosenStars[s.id] : s.maxStars;
  var btns=''; for(var i=1;i<=s.maxStars;i++)
    btns+='<button data-stars="'+i+'" class="'+(picked===i?'sel':'')+'">⭐ '+i+'</button>';
  return '<div class="card"><div class="row"><div class="chip">⭐</div><div class="grow">'+
    '<div class="title">'+esc(s.title)+'</div><div class="meta">Clara finished · '+esc(s.submittedAt)+
    ' · up to '+s.maxStars+' stars</div></div></div>'+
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

function viewHome(){
  var w=waiting(), wr=waitingRewards();
  var today=state.chores.filter(function(c){return c.active;});
  app.innerHTML =
   '<p class="sub">Good morning</p><h1>'+esc(state.familyName)+' ✨</h1>'+
   '<p class="sub">Signed in as '+esc(myName())+(live?' · live sync':' · demo mode')+'</p>'+
   '<div class="statgrid">'+
   '<div class="stat"><div class="num">'+w.length+'</div><div class="lbl">⭐ To rate</div></div>'+
   '<div class="stat"><div class="num">'+wr.length+'</div><div class="lbl">🎁 Requests</div></div>'+
   '<div class="stat" id="home-stars" style="cursor:pointer"><div class="num">'+state.clara.stars+'</div><div class="lbl">⭐ Clara stars · tap to edit</div></div></div>'+
   '<div class="grid2"><div class="card"><div class="meta">🎄 CHRISTMAS</div><div class="num" style="font-size:30px;font-weight:800;color:var(--accent)">'+daysUntil(12,25)+'</div><div class="meta">days to go</div></div>'+
   '<div class="card"><div class="meta">🎆 NEW YEARS</div><div class="num" style="font-size:30px;font-weight:800;color:var(--accent)">'+daysUntil(1,1)+'</div><div class="meta">days to go</div></div></div>'+
   (w.length?'<h2>Waiting to rate</h2>'+w.map(approvalCard).join(''):'')+
   '<h2>Today\'s chores</h2><div class="card"><div class="title">👾 Clara</div>'+
   today.map(function(c){
     var pend=w.some(function(s){return s.choreId===c.id;});
     return '<div class="row" style="margin-top:12px"><div class="chip">'+c.icon+'</div><div class="grow">'+
       '<div class="title">'+esc(c.title)+'</div><div class="meta">⭐ '+c.stars+' · by '+esc(c.dueTime)+
       (pend?' · <span class="waiting">waiting to rate</span>':'')+'</div></div></div>';
   }).join('')+'</div>'+
   '<h2>Pending rewards</h2><div class="card">'+(wr.length?wr.map(function(r){
     return '<div class="row"><div class="grow"><div class="title">'+esc(r.title)+'</div>'+
     '<div class="meta">⭐ '+r.stars+' stars</div></div>'+
     '<button class="btn btn-accent btn-sm" data-reward-ok="'+r.id+'">Approve</button>'+
     '<button class="btn btn-soft btn-sm" data-reward-back="'+r.id+'">Send back</button></div>';
   }).join(''):'<div class="meta">No reward requests waiting right now.</div>')+'</div>'+
   '<div class="card" style="background:#123524;color:#eaffea"><div class="row"><div class="grow">'+
   '<div class="title">📺 Family Hub TV</div><div class="meta" style="color:#bfe3c8">Showing: '+
   esc((state.hub.pages.find(function(p){return p.id===state.hub.currentPageId;})||{}).name||'')+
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
  document.getElementById('go-tv').onclick=function(){tab='tv';render();};
  document.getElementById('home-stars').onclick=function(){tab='stars';render();};
}

function viewChores(){
  app.innerHTML='<h1>Chores</h1><p class="sub">'+state.chores.filter(function(c){return c.active;}).length+
   ' chores in rotation · Clara</p>'+
   state.chores.map(function(c){
     return '<div class="card"><div class="row"><div class="chip">'+c.icon+'</div><div class="grow">'+
     '<div class="title">'+esc(c.title)+'</div><div class="meta">'+esc(c.schedule)+' · ⭐ '+c.stars+
     ' · by '+esc(c.dueTime)+' · added by '+esc(c.addedBy)+(c.active?'':' · OFF')+'</div></div>'+
     '<button class="btn btn-soft btn-sm" data-toggle="'+c.id+'">'+(c.active?'Turn off':'Turn on')+'</button>'+
     '<button class="btn btn-soft btn-sm" data-del="'+c.id+'">🗑</button></div></div>';
   }).join('')+
   '<h2>+ New chore</h2><div class="card"><label>Chore name</label><input id="nc-title" placeholder="Feed the cat">'+
   '<label>Stars (up to)</label><input id="nc-stars" type="number" value="3" min="1" max="20">'+
   '<label>Schedule</label><input id="nc-sched" value="Every day">'+
   '<label>Due by</label><input id="nc-due" value="7:00 PM">'+
   '<button class="btn btn-accent" id="nc-add">Add chore</button></div>';
  app.querySelectorAll('[data-toggle]').forEach(function(b){ b.onclick=function(){
    var c=state.chores.find(function(x){return x.id===b.dataset.toggle;}); if(!c)return;
    if(live){ FB.saveChore(Object.assign({},c,{active:!c.active})).catch(liveFail); return; }
    c.active=!c.active; save(); }; });
  app.querySelectorAll('[data-del]').forEach(function(b){ b.onclick=function(){
    if(live){ FB.deleteChore(b.dataset.del).catch(liveFail); return; }
    state.chores=state.chores.filter(function(x){return x.id!==b.dataset.del;}); save(); }; });
  document.getElementById('nc-add').onclick=function(){
    var title=document.getElementById('nc-title').value.trim(); if(!title){toast('Name the chore first');return;}
    var chore={id:'chore-'+Date.now(),title:title,icon:'⭐',
      stars:Number(document.getElementById('nc-stars').value)||3,
      schedule:document.getElementById('nc-sched').value,days:[0,1,2,3,4,5,6],
      dueTime:document.getElementById('nc-due').value,assignee:'clara',active:true,
      addedBy:myName()};
    if(live){ FB.saveChore(chore).then(function(){toast('Chore added');}).catch(liveFail); return; }
    state.chores.push(chore);
    toast('Chore added'); save(); };
}

function calEventCard(e){
  var meta=[e.when]; if(e.location) meta.push(e.location);
  return '<div class="card"><div class="row"><div class="chip">'+(e.allDay?'📅':'🕒')+'</div><div class="grow">'+
    '<div class="title">'+esc(e.title)+'</div><div class="meta">'+esc(meta.join(' · '))+'</div></div>'+
    (e.recurring?'<span class="pill">Repeats</span>':'')+'</div></div>';
}
function calEventsHtml(events){
  if(!CAL) return '';
  return CAL.groupByDay(events).map(function(g){
    return '<div class="cal-day">'+esc(g.label)+'</div>'+g.events.map(calEventCard).join('');
  }).join('');
}
function viewCalendar(){
  var head='<h1>Calendar</h1><p class="sub">Read-only from Google Calendar (via your calendar worker). '+
    'Add events in Google Calendar or ask Astro — they show here and on the TV.</p>';
  if(!CAL || calState.status==='disabled'){
    app.innerHTML=head+
      '<div class="card"><div class="title">Calendar worker not connected yet</div><div class="meta">Deploy calendar-worker/ '+
      'and set CALENDAR_WORKER_URL in shared/firebase-config.js (README Step 4), then rebuild the app. '+
      'Never paste the secret iCal link into the app.</div></div>'+
      '<h2>Sample events</h2>'+state.calendarDemo.map(function(e){
        return '<div class="card"><div class="row"><div class="chip">📅</div><div class="grow">'+
        '<div class="title">'+esc(e.title)+'</div><div class="meta">'+esc(e.when)+'</div></div></div></div>';
      }).join('');
    return;
  }
  var events=calState.events||[], status=calState.status, html=head;
  if(status==='loading' && !events.length){
    html+='<div class="card"><div class="title">Loading calendar…</div><div class="meta">Fetching the next 30 days from your calendar worker.</div></div>';
  } else if(status==='error' && !events.length){
    html+='<div class="card"><div class="title">Couldn\'t load the calendar</div><div class="meta">'+esc(calState.error||'Unknown error')+
      '</div><button class="btn btn-soft" id="cal-refresh" style="margin-top:10px">Try again</button></div>';
  } else {
    if(status==='error') html+='<div class="card"><div class="meta">⚠️ '+esc(calState.error||'Refresh failed')+' — showing the last loaded events.</div></div>';
    html+=events.length?calEventsHtml(events):
      '<div class="card"><div class="title">No events in the next 30 days</div><div class="meta">Add one in Google Calendar and it will show up here within a few minutes.</div></div>';
    var updated=CAL.formatUpdated(calState.fetchedAt);
    html+='<div class="card"><div class="row"><div class="grow"><div class="meta">'+
      (updated?'Updated '+esc(updated)+' · ':'')+'Read-only · refreshes every 5 minutes'+
      (status==='loading'?' · refreshing…':'')+'</div></div>'+
      '<button class="btn btn-soft btn-sm" id="cal-refresh" '+(status==='loading'?'disabled':'')+'>Refresh</button></div>'+
      '<div class="meta" style="margin-top:8px">Recurring events are expanded for the next 30 days. The secret iCal link stays only in the Cloudflare worker.</div></div>';
  }
  app.innerHTML=html;
  var btn=document.getElementById('cal-refresh');
  if(btn) btn.onclick=function(){ if(calClient) calClient.refresh(); };
}

function viewStars(){
  app.innerHTML='<h1>Stars</h1><div class="card"><div class="title">👾 Clara: ⭐ '+state.clara.stars+' stars</div>'+
   '<div class="meta">'+state.clara.streakDays+'-day streak</div></div>'+
   '<h2>Edit star amount</h2><div class="card"><label>Clara\'s stars right now</label>'+
   '<input id="stars-set" type="number" min="0" max="1000000" step="1" value="'+state.clara.stars+'">'+
   '<div class="chips">'+
   '<button class="btn btn-soft btn-sm" data-star-adj="-5">−5</button>'+
   '<button class="btn btn-soft btn-sm" data-star-adj="-1">−1</button>'+
   '<button class="btn btn-soft btn-sm" data-star-adj="1">+1</button>'+
   '<button class="btn btn-soft btn-sm" data-star-adj="5">+5</button>'+
   '<button class="btn btn-soft btn-sm" data-star-adj="10">+10</button></div>'+
   '<button class="btn btn-accent" id="stars-save">Save star amount</button>'+
   '<div class="meta" style="margin-top:8px">Parents can fix the balance or add bonus stars anytime. '+
   'Saves in history and updates Clara\'s app and the TV stars card.</div></div>'+
   '<div class="private-note">🔒 Parent-only: at your private rate that is about $'+
   FH.starValueDollars(state.clara.stars)+' of rewards. Clara and the TV never see dollar values.</div>'+
   '<h2>History</h2>'+state.history.map(function(h){
     return '<div class="card"><div class="title">'+esc(h.text)+'</div><div class="meta">'+esc(h.at)+'</div></div>';
   }).join('');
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

function viewRewards(){
  function rewardCard(r){
    return '<div class="card"><div class="row"><div class="chip">'+r.icon+'</div><div class="grow">'+
    '<div class="title">'+esc(r.title)+'</div><div class="meta">⭐ '+r.stars+' stars · parent value $'+
    FH.starValueDollars(r.stars)+'</div></div>'+
    '<button class="btn btn-soft btn-sm" data-rdel="'+r.id+'">🗑</button></div></div>';
  }
  app.innerHTML='<h1>Rewards</h1><p class="sub">What stars can be traded for. Dollar values are parent-only pricing help.</p>'+
   '<h2>Rewards</h2>'+state.rewards.filter(function(r){return r.kind==='reward';}).map(rewardCard).join('')+
   '<h2>Avatars · monster items</h2><p class="sub">Star prices for Clara\'s monster shop. Dollar values are parent-only pricing help. Hidden items disappear from her shop.</p>'+
   (function(){
     if(!MONSTER_CATALOG) return '';
     var out='';
     ['hats','clothes','face','props','pets','backdrops'].forEach(function(cat){
       MONSTER_CATALOG.items.filter(function(x){return x.category===cat;}).forEach(function(raw){
         var it=FH.findCatalogItem(state, raw.id) || {};
         var hidden=((state.shop&&state.shop.hidden)||[]).indexOf(raw.id)>=0;
         out+='<div class="card"><div class="row">'+
           (it.png?'<div class="chip"><img src="'+esc(monsterBase()+it.png)+'" style="width:32px;height:32px"></div>':'')+
           '<div class="grow"><div class="title">'+esc(it.title)+(hidden?' <span class="pill">Hidden</span>':'')+'</div>'+
           '<div class="meta">⭐ '+it.stars+' stars · parent $'+FH.starValueDollars(it.stars)+'</div></div>'+
           '<button class="btn btn-soft btn-sm" data-gift="'+it.id+'">Gift</button></div>'+
           '<div class="row" style="margin-top:8px"><input type="number" min="1" value="'+it.stars+'" data-price-in="'+it.id+'" style="width:88px">'+
           '<button class="btn btn-soft btn-sm" data-price-save="'+it.id+'">Save ⭐ price</button>'+
           '<button class="btn btn-soft btn-sm" data-hide="'+it.id+'" data-hidden="'+(hidden?'1':'0')+'">'+(hidden?'Show':'Hide')+'</button></div></div>';
       });
     });
     return out;
   })()+
   '<h2>+ New reward</h2><div class="card"><label>Name</label><input id="nr-title" placeholder="Stay up 30 min late">'+
   '<label>Stars</label><input id="nr-stars" type="number" value="10" min="1">'+
   '<div class="meta" id="nr-value"></div>'+
   '<button class="btn btn-accent" id="nr-add">Add reward</button></div>';
  var starsIn=document.getElementById('nr-stars'), val=document.getElementById('nr-value');
  function upd(){ val.textContent='Parent-only value: about $'+FH.starValueDollars(Number(starsIn.value)||0); }
  starsIn.oninput=upd; upd();
  app.querySelectorAll('[data-rdel]').forEach(function(b){ b.onclick=function(){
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
  document.getElementById('nr-add').onclick=function(){
    var title=document.getElementById('nr-title').value.trim(); if(!title){toast('Name it first');return;}
    var reward={id:'reward-'+Date.now(),title:title,icon:'🎁',
      stars:Number(starsIn.value)||10,kind:'reward',active:true};
    if(live){ FB.saveReward(reward).then(function(){toast('Reward added');}).catch(liveFail); return; }
    state.rewards.push(reward);
    toast('Reward added'); save(); };
}

function updateHub(mutator, msg){
  if(live){
    var hub=JSON.parse(JSON.stringify(state.hub));
    mutator(hub);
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
  var sz=card.querySelector('.tvgsize'); if (sz) sz.textContent=e.w+'×'+e.h;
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
        '<div class="meta">col '+sel.col+', row '+sel.row+' · '+sel.w+' × '+sel.h+' cells</div></div></div>'+
        '<div class="chips">'+
        '<button class="btn btn-soft btn-sm" data-act="w-"'+(sel.w<=1?' disabled':'')+'>W −</button>'+
        '<button class="btn btn-soft btn-sm" data-act="w+"'+(sel.col+sel.w>=G.COLS?' disabled':'')+'>W +</button>'+
        '<button class="btn btn-soft btn-sm" data-act="h-"'+(sel.h<=1?' disabled':'')+'>H −</button>'+
        '<button class="btn btn-soft btn-sm" data-act="h+"'+(sel.row+sel.h>=G.ROWS?' disabled':'')+'>H +</button>'+
        '<button class="btn btn-soft btn-sm" data-act="front">Bring to front</button>'+
        '<button class="btn btn-soft btn-sm" data-act="remove">Remove</button></div>';
    } else {
      html+='<div class="meta">Tap a card to select it, drag a card to move it, or drag its ◢ corner to resize. Everything snaps to the 10 × 7 grid. Overlap is OK — the card you move goes to the front.</div>';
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
      '<div class="tvgsize">'+e.w+'×'+e.h+'</div>'+
      '<div class="tvgresize" aria-label="Resize"></div></div>';
  }).join('');
  var ss=state.hub.slideshow||{enabled:true,secondsPerPhoto:8,photos:[]};
  var photos=Array.isArray(ss.photos)?ss.photos:[];
  var nd=state.hub.nightDim||{enabled:true,start:'9:00 PM',end:'7:00 AM'};
  app.innerHTML='<h1>TV Hub</h1><p class="sub">Control what the Roku family hub shows. Changes sync through Firebase; '+
   'in demo they save on this device.</p>'+
   '<h2>TV layout — 10 × 7 grid</h2>'+
   '<div class="tvgrid" id="tvgrid">'+gridHtml+'</div>'+
   '<div class="tvglegend">Editing <b>'+esc(editPage?editPage.name:'')+'</b>'+(onTv?' (on TV)':' — press Show now to put it on TV')+
   '. Drag to move, ◢ corner to resize; snaps to the grid.</div>'+
   '<div id="tvtools"></div>'+
   '<h2>Pages</h2>'+state.hub.pages.map(function(p){
     return '<div class="card"><div class="row"><div class="grow"><div class="title">'+esc(p.name)+'</div>'+
     '<div class="meta">'+esc(p.type)+' · '+(G?G.widgetsOf(G.layoutForPage(p)).join(', '):p.widgets.join(', '))+'</div></div>'+
     (p.id===state.hub.currentPageId?'<span class="pill">ON TV</span>':
       '<button class="btn btn-accent btn-sm" data-show="'+p.id+'">Show now</button>')+
     (p.type!=='slideshow' && editPage && p.id!==editPage.id ?
       ' <button class="btn btn-soft btn-sm" data-edit-page="'+p.id+'">Edit</button>':'')+
     '</div></div>';
   }).join('')+
   '<div class="card"><label>New page name</label><input id="np-name" placeholder="Projects">'+
   '<button class="btn btn-soft" id="np-add">+ Add page</button></div>'+
   '<h2>Slideshow & night dim</h2><div class="card">'+
   '<div class="row"><div class="grow"><div class="title">Photo slideshow</div><div class="meta">'+
   (ss.secondsPerPhoto||8)+' seconds per photo · '+photos.length+' photo'+(photos.length===1?'':'s')+'</div></div>'+
   '<button class="btn btn-soft btn-sm" id="ss-toggle">'+(ss.enabled?'On':'Off')+'</button></div>'+
   '<label>Seconds per photo</label><input id="ss-secs" type="number" min="2" max="3600" value="'+(ss.secondsPerPhoto||8)+'">'+
   photos.map(function(u,i){ return '<div class="row" style="margin-top:8px"><div class="grow meta" style="word-break:break-all">'+esc(u)+'</div>'+
     '<button class="btn btn-soft btn-sm" data-photo-del="'+i+'">Remove</button></div>'; }).join('')+
   '<label>Add photo URL (https://…/photo.jpg)</label><input id="ss-photo" placeholder="https://…/photo.jpg">'+
   '<button class="btn btn-soft" id="ss-photo-add">Add photo</button>'+
   '<div class="row" style="margin-top:14px"><div class="grow"><div class="title">Night dim</div><div class="meta">'+
   esc(nd.start)+' – '+esc(nd.end)+'</div></div>'+
   '<button class="btn btn-soft btn-sm" id="nd-toggle">'+(nd.enabled?'On':'Off')+'</button></div>'+
   '<div class="grid2"><div><label>Dim starts</label><input id="nd-start" type="time" value="'+labelToTime(nd.start)+'"></div>'+
   '<div><label>Dim ends</label><input id="nd-end" type="time" value="'+labelToTime(nd.end)+'"></div></div>'+
   '<button class="btn btn-accent" id="send-tv" style="margin-top:14px">Send to TV</button></div>'+
   '<h2>Shopping list (shows on TV)</h2><div class="card">'+
   state.hub.shopping.map(function(s,i){return '<div class="row"><div class="grow title">'+esc(s)+'</div>'+
     '<button class="btn btn-soft btn-sm" data-shop-del="'+i+'">Done</button></div>';}).join('')+
   '<label>Add item</label><input id="shop-add" placeholder="Bread">'+
   '<button class="btn btn-soft" id="shop-btn">Add</button></div>';
  app.querySelectorAll('[data-show]').forEach(function(b){ b.onclick=function(){
    tvEditPage=null; tvSelected=null;
    updateHub(function(h){ h.currentPageId=b.dataset.show; },'Showing on TV'); }; });
  app.querySelectorAll('[data-edit-page]').forEach(function(b){ b.onclick=function(){
    tvEditPage=b.dataset.editPage; tvSelected=null; render(); }; });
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
    if(!/^https?:\/\/\S+$/i.test(url)){ toast('Use an http(s) photo URL'); return; }
    if(photos.length>=60){ toast('Photo list is full (60 max)'); return; }
    updateHub(function(h){ if(!h.slideshow) h.slideshow={enabled:true,secondsPerPhoto:8,photos:[]};
      if(!Array.isArray(h.slideshow.photos)) h.slideshow.photos=[];
      h.slideshow.photos.push(url); },'Photo added to slideshow'); };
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
}

function detectTz(){
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch(e){ return ''; }
}
function notifySettings(){ return FH.normalizeNotificationSettings(state && state.notifications); }
function notifyCard(){
  var n = notifySettings();
  var native = !!(window.FamilyHubNotify && window.FamilyHubNotify.supported && window.FamilyHubNotify.supported());
  var st = (window.FamilyHubNotify && window.FamilyHubNotify.status) ? window.FamilyHubNotify.status() : { native:native };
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
  var statusTxt = native
    ? (st.hasToken ? 'This phone is registered for pushes.' : (st.started ? 'Waiting for the push token…' : 'Allow notifications on this phone to receive pushes.'))
    : 'Not in the phone app — pushes open in the installed Family Hub / Chore Stars apps. Settings still save for all phones.';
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
    '<button class="btn btn-accent" id="nt-save">Save notifications</button> '+
    '<button class="btn btn-soft" id="nt-test">Send test push</button>'+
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
        toast(r.sent ? 'Test push sent to this phone 🔔' : 'Worker reached — no registered phone tokens for your role yet');
      } else {
        toast((r && r.error) || 'Notifications worker is not set up yet');
      }
    }).catch(function(){ testBtn.disabled=false; toast('Could not reach notifications worker'); });
  };
}

function viewFamily(){
  var t=state.theme;
  var sug=FH.suggestPresetKey?FH.suggestPresetKey():null;
  var signedIn = live ? '<div class="card"><div class="title">🔐 '+esc(myName())+'</div>'+
    '<div class="meta">'+esc((liveUser&&liveUser.email)||'')+' · live sync · role: '+esc((liveMember&&liveMember.role)||'parent')+'</div>'+
    '<button class="btn btn-soft" id="sign-out" style="margin-top:10px">Sign out</button></div>' : '';
  app.innerHTML='<h1>Family</h1><p class="sub">Two parents, both full control. Clara is the kid. TV is display-only.</p>'+
   signedIn+
   '<div class="card"><div class="title">App updates</div><div class="meta">Web changes update automatically when you reopen the app. '+
   'Native app updates show an Update available banner and install with one tap.</div>'+
   '<button class="btn btn-soft" id="check-updates" style="margin-top:10px">Check for updates</button></div>'+
   notifyCard()+
   state.members.map(function(m){
     return '<div class="card"><div class="row"><div class="chip">'+m.avatar+'</div><div class="grow">'+
     '<div class="title">'+esc(m.name)+'</div><div class="meta">Role: '+esc(m.role)+'</div></div>'+
     (!live && m.role==='parent'?'<button class="btn '+(me===m.id?'btn-accent':'btn-soft')+' btn-sm" data-me="'+m.id+'">'+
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
   '<input id="bg-url" placeholder="https://…/family-photo.jpg" value="'+
     (t.background&&t.background.type==='image'?esc(t.background.value):'')+'">'+
   '<label>…or pick a photo from this phone '+(live?'(demo only)':'(demo)')+'</label><input id="bg-file" type="file" accept="image/*">'+
   '<label>Background softness (white overlay 0–80%)</label>'+
   '<input id="bg-overlay" type="range" min="0" max="80" value="'+Math.round(((t.background||{}).overlay||0)*100)+'">'+
   '<div class="grid2"><div><label>Accent color</label><input id="c-accent" type="color" value="'+t.accent+'"></div>'+
   '<div><label>Text color</label><input id="c-ink" type="color" value="'+t.ink+'"></div>'+
   '<div><label>Card color</label><input id="c-card" type="color" value="'+t.card+'"></div>'+
   '<div><label>Icon chip color</label><input id="c-chip" type="color" value="'+t.chip+'"></div></div>'+
   '<button class="btn btn-accent" id="theme-apply">Apply everywhere</button> '+
   (live?'':'<button class="btn btn-soft" id="theme-reset">Reset demo data</button>')+
   '<div class="meta" style="margin-top:10px">Photo tip: Firebase free tier has no file storage, so host the '+
   'background photo somewhere with a link (Firebase Hosting, Google Photos shared link may not hotlink) and paste the URL. '+
   (live?'Phone-picked photos only work in demo; live mode uses the image URL.':'Phone-picked photos work in demo on this device.')+'</div></div>';
  var bgpv=document.getElementById('bg-preview');
  if(bgpv && t.background) bgpv.style.background=t.background.value;

  if(live){
    var so=document.getElementById('sign-out'); if(so) so.onclick=signOutNow;
    var sf=document.getElementById('seed-family'); if(sf) sf.onclick=function(){
      FB.seedFamily().then(function(){ toast('Starter data loaded'); }).catch(liveFail);
    };
  } else {
    app.querySelectorAll('[data-me]').forEach(function(b){ b.onclick=function(){me=b.dataset.me;toast('Now acting as '+FH.memberById(state,me).name);render();}; });
  }
  app.querySelectorAll('[data-preset]').forEach(function(el){ el.onclick=function(){
    var preset=JSON.parse(JSON.stringify(FH.THEME_PRESETS[el.dataset.preset]));
    if(live){
      FB.saveTheme(preset).then(function(){ toast('Theme applied everywhere ✨'); }).catch(liveFail);
      return;
    }
    if(!FH.canEditTheme(state,me)){toast('Only a parent can change theme');return;}
    state.theme=preset;
    toast('Theme applied everywhere ✨'); save(); }; });
  var pickedDataUrl='';
  document.getElementById('bg-file').onchange=function(e){
    var f=e.target.files[0]; if(!f)return;
    if(live){ toast('Live mode: host the photo and paste its URL instead'); e.target.value=''; return; }
    var r=new FileReader(); r.onload=function(){pickedDataUrl=r.result;toast('Photo picked — tap Apply everywhere');};
    r.readAsDataURL(f); };
  document.getElementById('theme-apply').onclick=function(){
    if(!live && !FH.canEditTheme(state,me)){toast('Only a parent can change theme');return;}
    var url=document.getElementById('bg-url').value.trim();
    var theme=JSON.parse(JSON.stringify(state.theme));
    if(!theme.background) theme.background={type:'gradient',value:'linear-gradient(160deg,'+theme.bg+','+theme.bg2+')',overlay:0};
    if(pickedDataUrl) theme.background={type:'image',value:pickedDataUrl,overlay:0};
    else if(url) theme.background={type:'image',value:url,overlay:0};
    theme.background.overlay=Number(document.getElementById('bg-overlay').value)/100;
    theme.accent=document.getElementById('c-accent').value;
    theme.ink=document.getElementById('c-ink').value;
    theme.card=document.getElementById('c-card').value;
    theme.chip=document.getElementById('c-chip').value;
    if(live){
      FB.saveTheme(theme).then(function(){ toast('Theme applied everywhere ✨'); }).catch(liveFail);
      return;
    }
    state.theme=theme;
    toast('Theme applied everywhere ✨'); save(); };
  wireNotifications();
  var resetBtn=document.getElementById('theme-reset');
  if(resetBtn) resetBtn.onclick=function(){ state=FH.resetDemo(); FH.saveState(state); toast('Demo reset'); render(); };
  var checkBtn=document.getElementById('check-updates');
  if(checkBtn) checkBtn.onclick=function(){
    var U=window.FamilyHubUpdater;
    if(!U){ toast('Updater not loaded'); return; }
    checkBtn.disabled=true;
    U.checkNow().then(function(r){
      checkBtn.disabled=false;
      if(r.status==='update') toast('Update available — tap Update now');
      else if(r.status==='current') toast('App is up to date'+(r.versionName?' (v'+r.versionName+')':''));
      else toast('Web changes update automatically');
    }).catch(function(){
      checkBtn.disabled=false;
      toast('Could not check for updates — check your connection');
    });
  };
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
