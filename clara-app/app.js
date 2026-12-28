/* Clara app. Stars only — NEVER show dollar values here.
   Demo mode: localStorage (shared/core.js). Live mode: shared/firebase.js. */
(function(){
'use strict';
var FH=window.FamilyHub, FB=window.FamilyHubFirebase||null, live=!!(FB&&FB.enabled());
var state=live?null:FH.loadState(), tab='home';
var liveStage=live?'loading':'demo'; // loading|signin|connecting|ready|denied|nomember|error
var liveUser=null, liveMember=null, liveError='';
var TABS=[['home','🏠','Home'],['chores','☰','Chores'],['monster','👾','Monster'],
  ['stars','⭐','Stars'],['rewards','🎁','Rewards'],['family','👨‍👩‍👧','Family']];
var app=document.getElementById('app'), nav=document.getElementById('nav');
var pendingCue=null, monsterApi=null;
var seen={ready:false,subs:{},reqs:{},owned:[]};
var CAT_LABEL={hats:'Hats',clothes:'Clothes',face:'Face',props:'Props',pets:'Pets',backdrops:'Backdrops'};
function catLabel(c){return CAT_LABEL[c]||c;}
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
    pendingCue='wave';
    var subId='sub-'+Date.now();
    FB.createSubmission({id:subId,choreId:chore.id,title:chore.title,
      maxStars:chore.stars,submittedAt:'Just now'})
      .then(function(){
        toast('Sent to Mom & Dad! ⭐');
        notify('choreSubmitted',{submissionId:subId,choreId:chore.id,title:chore.title,maxStars:chore.stars});
      })
      .catch(liveFail);
    return;
  }
  var r=FH.submitChore(state,b.dataset.done,'clara','Just now');
  if(r.ok) pendingCue='wave';
  toast(r.ok?'Sent to Mom & Dad! ⭐':r.error); save(); };}); }
function detectCues(){
  if(!state||!state.clara) return;
  if(seen.ready){
    var cue=null;
    (state.submissions||[]).forEach(function(s){
      if(s.status==='approved'&&seen.subs[s.id]==='waiting') cue='clap';
    });
    (state.rewardRequests||[]).forEach(function(r){
      if(r.status==='approved'&&seen.reqs[r.id]==='waiting') cue='dance';
    });
    var owned=(state.clara.avatar&&state.clara.avatar.owned)||[];
    owned.forEach(function(id){ if(seen.owned.indexOf(id)<0) cue=cue||'dance'; });
    if(cue) pendingCue=cue;
  }
  seen.ready=true;
  seen.subs={}; (state.submissions||[]).forEach(function(s){seen.subs[s.id]=s.status;});
  seen.reqs={}; (state.rewardRequests||[]).forEach(function(r){seen.reqs[r.id]=r.status;});
  seen.owned=((state.clara.avatar&&state.clara.avatar.owned)||[]).slice();
}
function render(){
  if(live&&liveStage!=='ready'){renderLiveGate();return;}
  if(!state.clara.avatar) state.clara.avatar=FH.defaultAvatar();
  detectCues();
  FH.applyTheme(state.theme,document.documentElement);
  nav.innerHTML=TABS.map(function(t){return '<button data-tab="'+t[0]+'" class="'+
    (tab===t[0]?'active':'')+'"><span class="ic">'+t[1]+'</span>'+t[2]+'</button>';}).join('');
  nav.querySelectorAll('button').forEach(function(b){
    b.onclick=function(){
      tab=b.dataset.tab;render();
    };
  });
  ({home:viewHome,chores:viewChores,monster:viewMonster,stars:viewStars,
    rewards:viewRewards,family:viewFamily})[tab]();
  app.querySelectorAll('[data-tab]').forEach(function(b){
    b.onclick=function(){tab=b.dataset.tab;render();};
  });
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
var notifyStarted=false;
var locShareTimer=null; var locSharing=false;
function startLocationSharing(){
  if(!navigator.geolocation){ toast('Location is not available on this device.'); return; }
  locSharing=true; try{localStorage.setItem('fh_loc_share','1');}catch(e){}
  toast('Location sharing on (updates while app is open)');
  pushLocationOnce(); if(locShareTimer) clearInterval(locShareTimer); locShareTimer=setInterval(pushLocationOnce,5*60*1000); render();
}
function stopLocationSharing(){
  locSharing=false; try{localStorage.removeItem('fh_loc_share');}catch(e){}
  if(locShareTimer){ clearInterval(locShareTimer); locShareTimer=null; }
  if(live && FB && FB.clearLocation) FB.clearLocation().catch(function(){});
  toast('Location sharing off'); render();
}
function pushLocationOnce(){
  if(!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(function(pos){
    var c=pos.coords||{};
    var payload={lat:c.latitude, lon:c.longitude, accuracy:c.accuracy||0, sharing:true, name:(state&&state.clara&&state.clara.name)?state.clara.name:'Clara'};
    if(live && FB && FB.saveLocation){ FB.saveLocation(payload).catch(function(err){ console.warn('loc save failed', err); }); }
  }, function(err){ console.warn('location error', err); toast('Could not get location. Check phone permission.'); }, {enableHighAccuracy:true, timeout:15000, maximumAge:60000});
}
function restoreLocationSharing(){ var on=false; try{on=localStorage.getItem('fh_loc_share')==='1';}catch(e){} if(on && !locSharing){ locSharing=true; if(locShareTimer) clearInterval(locShareTimer); locShareTimer=setInterval(pushLocationOnce,5*60*1000); pushLocationOnce(); } }
function startNotify(){
  if(!live || !window.FamilyHubNotify) return;
  window.FamilyHubNotify.start({
    onTap:function(t){ if(t){ tab=t; render(); } },
    register:function(token, platform){ return (FB && FB.registerDevice) ? FB.registerDevice(token, platform) : null; }
  });
}
function notify(event, data){
  if(!live || !FB || !FB.notify) return;
  FB.notify(event, data).catch(function(){});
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
      if(liveStage==='ready' && !notifyStarted){ notifyStarted=true; startNotify(); restoreLocationSharing(); }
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
   '<div class="card"><div class="row"><div id="home-monster" style="width:92px;flex:0 0 92px"></div><div class="grow">'+
   '<div class="title" style="font-size:30px">⭐ '+state.clara.stars+' stars</div>'+
   '<span class="pill" style="background:var(--gold)">🔥 '+state.clara.streakDays+'-day streak — keep going!</span>'+
   '</div></div></div>'+
   '<h2>Today\'s chores</h2>'+today.map(function(c){return choreCard(c,false);}).join('')+
   '<h2>Save up for…</h2><div class="grid2">'+
   state.rewards.filter(function(r){return r.kind==='reward';}).slice(0,4).map(function(r){
     return '<div class="card"><div style="font-size:34px">'+r.icon+'</div>'+
     '<div class="title">⭐ '+r.stars+'</div><div class="meta">'+esc(r.title)+'</div></div>';
   }).join('')+'</div>';
  renderHomeMonster();
  wireDone();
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
function monsterAnimation(){
  var h=new Date().getHours();
  return h>=20?'sleep':'idle';
}
function renderHomeMonster(){
  var el=document.getElementById('home-monster');
  if (!el || typeof MonsterAvatar === 'undefined') return;
  var av=state.clara.avatar || FH.defaultAvatar();
  mountMonster(el,{basePath:monsterBase(), monster:av.monster, color:av.color,
    equipped:av.equipped||{hats:null,clothes:null,face:null,props:null,pets:null,backdrops:null},
    animation:monsterAnimation()});
}
function mountMonster(el,opts){
  if(pendingCue){ opts.animation=pendingCue; pendingCue=null; }
  else if(!opts.animation) opts.animation=monsterAnimation();
  return MonsterAvatar.mount(el,opts).then(function(api){ monsterApi=api; return api; });
}
function viewChores(){
  app.innerHTML='<h1>My chores</h1><p class="sub">Tap I DID IT when you finish. Mom or Dad rates it and stars land here.</p>'+
   state.chores.filter(function(c){return c.active;}).map(function(c){return choreCard(c,true);}).join('');
  wireDone();
}
function findItem(id){
  if (FH.findCatalogItem) { var r=FH.findCatalogItem(state,id); if (r) return r; }
  return (state.rewards||[]).find(function(r){return r.id===id;})||null;
}
function setAvatarField(field,val){
  if (live){
    if (field==='monster'){ if(FB.setAvatar) FB.setAvatar({monster:val}).catch(liveFail); }
    else { if(FB.setAvatar) FB.setAvatar({color:val||null}).catch(liveFail); }
  } else {
    state.clara.avatar[field]=val;
    save();
  }
}
function takeOffById(id){
  var cat=null;
  if (MONSTER_CATALOG && MONSTER_CATALOG.items) {
    var it=MONSTER_CATALOG.items.find(function(x){return x.id===id;});
    if (it) cat=it.category;
  }
  if (live){
    if (FB.takeOffAvatarItem) FB.takeOffAvatarItem(cat).catch(liveFail);
  } else {
    var r=FH.takeOffItem(state,cat,id);
    if (r.ok){ save(); } else { toast(r.error); }
  }
}
function viewMonster(){
  var av=state.clara.avatar||FH.defaultAvatar();
  var ownedHtml='';
  (av.owned||[]).forEach(function(id){
    var it=findItem(id);
    if(!it) return '';
    var worn=av.equipped[it.category]===id;
    ownedHtml+='<div class="card"><div class="row">'+
      (it.png?'<div class="chip"><img src="'+esc(monsterBase()+it.png)+'" style="width:32px;height:32px"></div>':'')+
      '<div class="grow"><div class="title">'+esc(it.title)+'</div><div class="meta">'+esc(catLabel(it.category))+(worn?' · worn':'')+'</div></div>'+
      (worn?'<button class="btn btn-soft btn-sm" data-takeoff="'+id+'">Take off</button>':
        '<button class="btn btn-accent btn-sm" data-wear="'+id+'">Wear</button>')+'</div></div>';
  });
  if (!ownedHtml) ownedHtml='<div class="card"><div class="meta">No items owned yet.</div></div>';
  var addHtml='';
  if (MONSTER_CATALOG) {
    ['hats','clothes','face','props','pets','backdrops'].forEach(function(cat){
      var list=FH.getItemList(state,cat);
      if (!list.length) return;
      addHtml+='<h3>'+esc(catLabel(cat))+'</h3>';
      list.forEach(function(it){
        var owned=av.owned.indexOf(it.id)>=0;
        var afford=state.clara.stars>=it.stars;
        var pending=state.rewardRequests.some(function(x){return x.rewardId===it.id&&x.status==='waiting';});
        var action;
        if (pending) action='<span class="pill">Waiting…</span>';
        else if (owned) action='<span class="pill">Owned ✓</span>';
        else if (afford) action='<button class="btn btn-accent btn-sm" data-req="'+it.id+'">Ask</button>';
        else action='<button class="btn btn-soft btn-sm" disabled>Need '+(it.stars-state.clara.stars)+' more</button>';
        addHtml+='<div class="card"><div class="row">'+
          (it.png?'<div class="chip"><img src="'+esc(monsterBase()+it.png)+'" style="width:32px;height:32px"></div>':'')+
          '<div class="grow"><div class="title">'+esc(it.title)+'</div><div class="meta">⭐ '+it.stars+(owned?' · owned':'')+(pending?' · Waiting…':'')+'</div></div>'+
          action+'</div></div>';
      });
    });
  }
  var selHtml=function(items,valKey,val){var s='';(items||[]).forEach(function(it){s+='<option value="'+it[valKey]+'" '+(it[valKey]===val?'selected':'')+'>'+esc(it.name||it[valKey])+'</option>';});return s;};
  var html='<h1>Monster</h1><p class="sub">Pick a monster, color, and wear the items you own.</p>'+
   '<div class="card"><div style="max-width:260px;margin:0 auto"><div id="monster-stage"></div></div>'+
   '<div class="row" style="margin-top:8px">'+
   '<label>Monster</label><select id="mon-pick">'+selHtml(MONSTER_CATALOG?MONSTER_CATALOG.monsters:[], 'id', av.monster)+'</select>'+
   '<label>Color</label><select id="col-pick">'+selHtml(MONSTER_CATALOG?MONSTER_CATALOG.colors:[], 'id', av.color)+'</select></div></div>'+
   '<h2>My items</h2>'+ownedHtml+
   '<h2>Add items</h2>'+addHtml;
  app.innerHTML=html;
  renderMonsterStage('monster-stage');
  var mp=document.getElementById('mon-pick');
  if (mp) mp.onchange=function(){ setAvatarField('monster',mp.value); render(); };
  var cp=document.getElementById('col-pick');
  if (cp) cp.onchange=function(){ setAvatarField('color',cp.value); render(); };
  app.querySelectorAll('[data-req]').forEach(function(b){b.onclick=function(){
    var id=b.dataset.req;
    if (live){
      var it=findItem(id);
      if (!it) return;
      if (state.clara.stars<it.stars){toast('Not enough stars yet.');return;}
      var reqId='req-'+Date.now();
      FB.createRewardRequest({id:reqId,rewardId:id})
        .then(function(){
          toast('Asked Mom & Dad! 🎁');
          notify('rewardRequested',{requestId:reqId,rewardId:id,title:it.title,stars:it.stars,item:true});
        })
        .catch(liveFail);
      return;
    }
    var r=FH.requestReward(state,id,'clara');
    toast(r.ok?'Asked Mom & Dad! 🎁':r.error); save(); };});
  app.querySelectorAll('[data-takeoff]').forEach(function(b){b.onclick=function(){
    takeOffById(b.dataset.takeoff);
    render(); };});
  app.querySelectorAll('[data-wear]').forEach(function(b){b.onclick=function(){
    var id=b.dataset.wear;
    pendingCue='spin';
    if (live){
      if (FB.updateAvatarEquipped) FB.updateAvatarEquipped(findItem(id).category,id).catch(liveFail);
    } else {
      var cat=findItem(id).category;
      var r=FH.wearItem(state,cat,id);
      if (r.ok){ save(); } else { toast(r.error); }
    }
    render(); };});
}
function renderMonsterStage(id){
  var el=document.getElementById(id);
  if (!el || typeof MonsterAvatar === 'undefined') return;
  var av=state.clara.avatar||FH.defaultAvatar();
  mountMonster(el,{basePath:monsterBase(), monster:av.monster, color:av.color,
    equipped:av.equipped||{hats:null,clothes:null,face:null,props:null,pets:null,backdrops:null},
    animation:monsterAnimation()});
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
   '<h2>👾 Monster avatar items</h2>'+
   '<div class="card"><div class="row"><div class="grow">Monster items (hats, clothes, face, props, pets, backdrops) live on the Monster tab.</div>'+
   '<button class="btn btn-soft btn-sm" data-tab="monster">Open Monster tab</button></div></div>';
  app.querySelectorAll('[data-req]').forEach(function(b){b.onclick=function(){
    var reward=state.rewards.find(function(r){return r.id===b.dataset.req;});
    if(live){
      if(!reward)return;
      if(state.clara.stars<reward.stars){toast('Not enough stars yet.');return;}
      var reqId='req-'+Date.now();
      FB.createRewardRequest({id:reqId,rewardId:reward.id})
        .then(function(){
          toast('Asked Mom & Dad! 🎁');
          notify('rewardRequested',{requestId:reqId,rewardId:reward.id,title:reward.title,stars:reward.stars,item:false});
        })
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
  '<div class="card"><div class="title">Phone location sharing (TV map)</div><div class="meta">Opt-in. Shares this phone\'s location for the family TV map while the app is open.</div>'+
  '<div class="row" style="margin-top:10px"><span class="pill">'+(locSharing?'Sharing ON':'Sharing OFF')+'</span></div>'+
  '<div class="chips" style="margin-top:10px"><button class="btn '+(locSharing?'btn-soft':'btn-accent')+'" id="loc-share-start">Start sharing</button>'+
  '<button class="btn btn-soft" id="loc-share-stop">Stop sharing</button><button class="btn btn-soft" id="loc-share-now">Update now</button></div></div>'+
  '<div class="card"><div class="meta">Updates arrive automatically when you reopen the app.</div>'+
  '<button class="btn btn-soft btn-sm" id="check-updates" style="margin-top:10px">Check for updates</button></div>'+
  (live?'<div class="card"><div class="meta">Signed in as '+esc((liveUser&&liveUser.email)||'')+' · live sync</div>'+
    '<button class="btn btn-soft" id="sign-out" style="margin-top:10px">Sign out</button></div>':'');
  var so=document.getElementById('sign-out');
  if(so)so.onclick=signOutNow;
  var ls=document.getElementById('loc-share-start'); if(ls) ls.onclick=startLocationSharing;
  var lx=document.getElementById('loc-share-stop'); if(lx) lx.onclick=stopLocationSharing;
  var ln=document.getElementById('loc-share-now'); if(ln) ln.onclick=function(){ pushLocationOnce(); toast('Updating location...'); };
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
loadMonsterCatalog();
if(live){
  startLive();
}else{
  FH.onExternalChange(function(s){state=s;render();});
  render();
}
})();
