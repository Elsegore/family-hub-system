/* Clara app. Stars only — NEVER show dollar values here.
   Demo mode: localStorage (shared/core.js). Live mode: shared/firebase.js. */
(function(){
'use strict';
var FH=window.FamilyHub, FB=window.FamilyHubFirebase||null, live=!!(FB&&FB.enabled());
var state=live?null:FH.loadState(), tab='home';
var liveStage=live?'loading':'demo'; // loading|signin|connecting|ready|denied|nomember|error
var liveUser=null, liveMember=null, liveError='';
var TABS=[['home','🏠','Home'],['chores','☰','Chores'],['calendar','📅','Calendar'],
  ['stars','⭐','Stars'],['rewards','🎁','Rewards'],['family','👨‍👩‍👧','Family']];
var app=document.getElementById('app'), nav=document.getElementById('nav');
var CAL=window.FamilyHubCalendar||null;
var calState=CAL?CAL.initialState():{status:'disabled',events:[],fetchedAt:'',error:'',timezone:'',windowDays:30};
var calClient=CAL?CAL.createClient({onChange:function(st){
  calState=st;
  if(tab==='calendar'&&(liveStage==='demo'||liveStage==='ready'))render();
}}):null;
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){
  return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function save(){if(!live)FH.saveState(state);render();}
function toast(m){var t=document.getElementById('toast');
  t.innerHTML='<div class="toast">'+esc(m)+'</div>';setTimeout(function(){t.innerHTML='';},2600);}
function liveFail(e){toast(FB&&FB.errorText?FB.errorText(e):((e&&e.message)||String(e)));}
function waitingChore(id){return state.submissions.some(function(s){return s.choreId===id&&s.status==='waiting';});}
function choreCard(c,big){
  var w=waitingChore(c.id);
  return '<div class="card"><div class="row"><div class="chip">'+c.icon+'</div><div class="grow">'+
   '<div class="title">'+esc(c.title)+'</div><div class="meta">'+(w?
     '<span class="waiting">Waiting for Mom or Dad to rate ⭐</span>':
     '⭐ '+c.stars+' stars · '+esc(c.schedule)+' · by '+esc(c.dueTime))+'</div></div>'+
   (w?'<span class="pill">⭐ …</span>':
     '<button class="circle" data-done="'+c.id+'" aria-label="I did it">○</button>')+
   '</div>'+(big&&!w?'<button class="btn btn-gold" data-done="'+c.id+'" style="margin-top:12px;width:100%">I DID IT! ⭐</button>':'')+'</div>';
}
function wireDone(){ app.querySelectorAll('[data-done]').forEach(function(b){b.onclick=function(){
  var chore=state.chores.find(function(c){return c.id===b.dataset.done;});
  if(live){
    if(!chore||!chore.active){toast('Chore not found or turned off.');return;}
    FB.createSubmission({id:'sub-'+Date.now(),choreId:chore.id,title:chore.title,
      maxStars:chore.stars,submittedAt:'Just now'})
      .then(function(){toast('Sent to Mom & Dad! ⭐');})
      .catch(liveFail);
    return;
  }
  var r=FH.submitChore(state,b.dataset.done,'clara','Just now');
  toast(r.ok?'Sent to Mom & Dad! ⭐':r.error); save(); };}); }
function render(){
  if(live&&liveStage!=='ready'){renderLiveGate();return;}
  FH.applyTheme(state.theme,document.documentElement);
  nav.innerHTML=TABS.map(function(t){return '<button data-tab="'+t[0]+'" class="'+
    (tab===t[0]?'active':'')+'"><span class="ic">'+t[1]+'</span>'+t[2]+'</button>';}).join('');
  nav.querySelectorAll('button').forEach(function(b){b.onclick=function(){
    tab=b.dataset.tab;render();
    if(tab==='calendar'&&calClient&&calState.status!=='disabled'&&calClient.isStale(60000))calClient.refresh();
  };});
  ({home:viewHome,chores:viewChores,calendar:viewCalendar,stars:viewStars,
    rewards:viewRewards,family:viewFamily})[tab]();
}
function renderLiveGate(){
  nav.innerHTML='';
  FH.applyTheme(FH.THEME_PRESETS.mint,document.documentElement);
  if(liveStage==='loading'||liveStage==='connecting'){
    app.innerHTML='<p class="sub">Chore Stars — Clara</p><h1>Connecting…</h1>'+
      '<div class="card"><div class="title">Syncing your stars</div><div class="meta">'+
      (liveStage==='connecting'&&liveUser?'Signed in as '+esc(liveUser.email||'')+'. ':'')+
      'Loading chores, stars and theme…</div></div>';
    return;
  }
  if(liveStage==='signin'){
    app.innerHTML='<p class="sub">Chore Stars — Clara</p><h1>Hi Clara! ✨</h1>'+
      '<p class="sub">Sign in with your own account.</p>'+
      '<div class="card"><label>Email</label><input id="li-email" type="email" autocomplete="username" placeholder="clara@example.com">'+
      '<label>Password</label><input id="li-pass" type="password" autocomplete="current-password" placeholder="••••••••">'+
      '<button class="btn btn-accent" id="li-go" style="width:100%">Sign in</button>'+
      '<div id="li-err" class="meta" style="color:var(--accent);font-weight:700"></div></div>'+
      '<div class="card"><div class="meta">Ask Mom or Dad if you forgot your password. Only your kid account works here.</div></div>';
    var go=function(){
      var em=document.getElementById('li-email').value.trim();
      var pw=document.getElementById('li-pass').value;
      var err=document.getElementById('li-err');
      if(!em||!pw){err.textContent='Enter your email and password.';return;}
      err.textContent='Signing in…';
      FB.signIn(em,pw).catch(function(e){err.textContent=e.message||String(e);});
    };
    document.getElementById('li-go').onclick=go;
    document.getElementById('li-pass').onkeydown=function(e){if(e.key==='Enter')go();};
    return;
  }
  if(liveStage==='nomember'){
    app.innerHTML='<p class="sub">Chore Stars — Clara</p><h1>Account not linked</h1>'+
      '<div class="card"><div class="title">'+esc((liveUser&&liveUser.email)||'This account')+'</div>'+
      '<div class="meta">Signed in, but no member profile was found for this account. Ask Mom or Dad to add '+
      '<b>families/&lt;FAMILY_ID&gt;/members/&lt;your auth UID&gt;</b> with name, role: "kid", avatar in Firestore. '+
      'Then sign out and back in.</div>'+
      '<button class="btn btn-soft" id="gate-out" style="margin-top:12px">Sign out</button></div>';
    document.getElementById('gate-out').onclick=function(){FB.signOut().catch(liveFail);};
    return;
  }
  if(liveStage==='denied'){
    app.innerHTML='<p class="sub">Chore Stars — Clara</p><h1>Kid account needed</h1>'+
      '<div class="card"><div class="title">'+esc((liveMember&&liveMember.name)||(liveUser&&liveUser.email)||'This account')+'</div>'+
      '<div class="meta">This account\'s role is "'+esc((liveMember&&liveMember.role)||'unknown')+'". '+
      (liveMember&&liveMember.role==='parent'?'That is a parent account — use the Family Hub Parent app instead.':'The Clara app is only for the kid account.')+
      '</div><button class="btn btn-soft" id="gate-out" style="margin-top:12px">Sign out</button></div>';
    document.getElementById('gate-out').onclick=function(){FB.signOut().catch(liveFail);};
    return;
  }
  app.innerHTML='<p class="sub">Chore Stars — Clara</p><h1>Can\'t connect</h1>'+
    '<div class="card"><div class="title">Firebase setup needed</div><div class="meta">'+esc(liveError)+'</div>'+
    '<button class="btn btn-soft" id="gate-reload" style="margin-top:12px">Try again</button>'+
    (liveUser?' <button class="btn btn-soft" id="gate-out" style="margin-top:12px">Sign out</button>':'')+'</div>';
  document.getElementById('gate-reload').onclick=function(){location.reload();};
  if(liveUser)document.getElementById('gate-out').onclick=function(){FB.signOut().catch(liveFail);};
}
function startLive(){
  liveStage='loading';
  render();
  FB.init({
    onAuth:function(info){
      liveUser=info.user||null;
      liveMember=info.member||null;
      if(!info.user){liveStage='signin';liveError='';render();return;}
      if(!info.member){
        liveError=info.error||'';
        liveStage=(info.error==='no-member')?'nomember':'error';
        render();return;
      }
      if(info.member.role!=='kid'){liveStage='denied';render();return;}
      liveStage='connecting';
      render();
    },
    onState:function(s){
      state=s;
      if(liveStage==='connecting'||liveStage==='loading')liveStage='ready';
      render();
    },
    onError:function(msg){
      if(liveStage==='connecting'||liveStage==='loading'){liveError=msg;liveStage='error';render();}
      else toast(msg);
    }
  }).catch(function(e){
    liveError=FB.errorText?FB.errorText(e):((e&&e.message)||String(e));
    liveStage='error';
    render();
  });
}
function signOutNow(){
  tab='home';
  FB.signOut().then(function(){liveStage='signin';state=null;render();}).catch(liveFail);
}
function viewHome(){
  var today=state.chores.filter(function(c){return c.active;});
  app.innerHTML='<h1>Hi Clara! ✨</h1>'+
   '<div class="card"><div class="row"><div style="font-size:64px">👾</div><div class="grow">'+
   '<div class="title" style="font-size:30px">⭐ '+state.clara.stars+' stars</div>'+
   '<span class="pill" style="background:var(--gold)">🔥 '+state.clara.streakDays+'-day streak — keep going!</span>'+
   '</div></div></div>'+
   '<h2>Today\'s chores</h2>'+today.map(function(c){return choreCard(c,false);}).join('')+
   '<h2>Save up for…</h2><div class="grid2">'+
   state.rewards.filter(function(r){return r.kind==='reward';}).slice(0,4).map(function(r){
     return '<div class="card"><div style="font-size:34px">'+r.icon+'</div>'+
     '<div class="title">⭐ '+r.stars+'</div><div class="meta">'+esc(r.title)+'</div></div>';
   }).join('')+'</div>';
  wireDone();
}
function viewChores(){
  app.innerHTML='<h1>My chores</h1><p class="sub">Tap I DID IT when you finish. Mom or Dad rates it and stars land here.</p>'+
   state.chores.filter(function(c){return c.active;}).map(function(c){return choreCard(c,true);}).join('');
  wireDone();
}
function calEventCard(e){
  var meta=[e.when]; if(e.location) meta.push(e.location);
  return '<div class="card"><div class="row"><div class="chip">'+(e.allDay?'📅':'🕒')+'</div><div class="grow">'+
    '<div class="title">'+esc(e.title)+'</div><div class="meta">'+esc(meta.join(' · '))+'</div></div>'+
    (e.recurring?'<span class="pill">Repeats</span>':'')+'</div></div>';
}
function viewCalendar(){
  var head='<h1>Calendar</h1><p class="sub">Family events from Google Calendar — read-only. Add or change events in Google Calendar.</p>';
  if(!CAL||calState.status==='disabled'){
    app.innerHTML=head+
      '<div class="card"><div class="title">Calendar isn\'t connected yet</div><div class="meta">Ask Mom or Dad to finish calendar setup.</div></div>'+
      state.calendarDemo.map(function(e){
        return '<div class="card"><div class="row"><div class="chip">📅</div><div class="grow">'+
        '<div class="title">'+esc(e.title)+'</div><div class="meta">'+esc(e.when)+'</div></div></div></div>';
      }).join('');
    return;
  }
  var events=calState.events||[], status=calState.status, html=head;
  if(status==='loading'&&!events.length){
    html+='<div class="card"><div class="title">Loading calendar…</div><div class="meta">Getting the next 30 days of family events.</div></div>';
  } else if(status==='error'&&!events.length){
    html+='<div class="card"><div class="title">Couldn\'t load the calendar</div><div class="meta">'+esc(calState.error||'Unknown error')+
      '</div><button class="btn btn-soft" id="cal-refresh" style="margin-top:10px">Try again</button></div>';
  } else {
    if(status==='error') html+='<div class="card"><div class="meta">⚠️ '+esc(calState.error||'Refresh failed')+' — showing the last loaded events.</div></div>';
    html+=events.length?CAL.groupByDay(events).map(function(g){
      return '<div class="cal-day">'+esc(g.label)+'</div>'+g.events.map(calEventCard).join('');
    }).join(''):'<div class="card"><div class="title">No events in the next 30 days</div><div class="meta">Check back later!</div></div>';
    var updated=CAL.formatUpdated(calState.fetchedAt);
    html+='<div class="card"><div class="row"><div class="grow"><div class="meta">'+
      (updated?'Updated '+esc(updated)+' · ':'')+'Read-only'+(status==='loading'?' · refreshing…':'')+'</div></div>'+
      '<button class="btn btn-soft btn-sm" id="cal-refresh" '+(status==='loading'?'disabled':'')+'>Refresh</button></div></div>';
  }
  app.innerHTML=html;
  var btn=document.getElementById('cal-refresh');
  if(btn) btn.onclick=function(){ if(calClient) calClient.refresh(); };
}
function viewStars(){
  app.innerHTML='<h1>My stars</h1><div class="card"><div class="title" style="font-size:32px">⭐ '+
   state.clara.stars+' stars</div><div class="meta">🔥 '+state.clara.streakDays+'-day streak</div></div>'+
   '<h2>How I earned them</h2>'+state.history.map(function(h){
     return '<div class="card"><div class="title">'+esc(h.text)+'</div><div class="meta">'+esc(h.at)+'</div></div>';
   }).join('');
}
function viewRewards(){
  function card(r){
    var afford=state.clara.stars>=r.stars;
    var pending=state.rewardRequests.some(function(x){return x.rewardId===r.id&&x.status==='waiting';});
    return '<div class="card"><div class="row"><div class="chip">'+r.icon+'</div><div class="grow">'+
     '<div class="title">'+esc(r.title)+'</div><div class="meta">⭐ '+r.stars+' stars'+
     (afford?'':' · need '+(r.stars-state.clara.stars)+' more')+'</div></div>'+
     (pending?'<span class="pill">Waiting…</span>':
       '<button class="btn '+(afford?'btn-accent':'btn-soft')+' btn-sm" data-req="'+r.id+'" '+
       (afford?'':'disabled')+'>Ask</button>')+'</div></div>';
  }
  app.innerHTML='<h1>Rewards</h1><p class="sub">You have ⭐ '+state.clara.stars+' stars. Ask Mom or Dad to trade them!</p>'+
   state.rewards.filter(function(r){return r.kind==='reward';}).map(card).join('')+
   '<h2>👾 Monster avatar items</h2>'+state.rewards.filter(function(r){return r.kind==='avatar';}).map(card).join('');
  app.querySelectorAll('[data-req]').forEach(function(b){b.onclick=function(){
    var reward=state.rewards.find(function(r){return r.id===b.dataset.req;});
    if(live){
      if(!reward)return;
      if(state.clara.stars<reward.stars){toast('Not enough stars yet.');return;}
      FB.createRewardRequest({id:'req-'+Date.now(),rewardId:reward.id})
        .then(function(){toast('Asked Mom & Dad! 🎁');})
        .catch(liveFail);
      return;
    }
    var r=FH.requestReward(state,b.dataset.req,'clara');
    toast(r.ok?'Asked Mom & Dad! 🎁':r.error); save(); };}
  );
}
function viewFamily(){
  app.innerHTML='<h1>My family</h1>'+state.members.filter(function(m){return m.role!=='tv';}).map(function(m){
    return '<div class="card"><div class="row"><div class="chip">'+m.avatar+'</div><div class="grow">'+
    '<div class="title">'+esc(m.name)+'</div><div class="meta">'+(m.role==='parent'?'Parent':'That\'s me!')+
    '</div></div></div></div>';
  }).join('')+'<div class="card"><div class="meta">Theme and background are set by Mom & Dad and show up here automatically ✨</div></div>'+
  '<div class="card"><div class="meta">Updates arrive automatically when you reopen the app.</div>'+
  '<button class="btn btn-soft btn-sm" id="check-updates" style="margin-top:10px">Check for updates</button></div>'+
  (live?'<div class="card"><div class="meta">Signed in as '+esc((liveUser&&liveUser.email)||'')+' · live sync</div>'+
    '<button class="btn btn-soft" id="sign-out" style="margin-top:10px">Sign out</button></div>':'');
  var so=document.getElementById('sign-out');
  if(so)so.onclick=signOutNow;
  var cu=document.getElementById('check-updates');
  if(cu)cu.onclick=function(){
    var U=window.FamilyHubUpdater;
    if(!U){toast('Updater not loaded');return;}
    cu.disabled=true;
    U.checkNow().then(function(r){
      cu.disabled=false;
      if(r.status==='update')toast('Update available — tap Update now');
      else if(r.status==='current')toast('App is up to date'+(r.versionName?' (v'+r.versionName+')':''));
      else toast('Updates apply automatically');
    }).catch(function(){
      cu.disabled=false;
      toast('Could not check for updates — check your connection');
    });
  };
}
if(calClient)calClient.start();
if(live){
  startLive();
}else{
  FH.onExternalChange(function(s){state=s;render();});
  render();
}
})();
