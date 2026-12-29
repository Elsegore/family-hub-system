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
var locShareTimer=null; var locSharing=false, locBusy=false, locStatus='off', locMsg='', locPermission='unknown';
var locBg={supported:false, running:false, foregroundPermission:false, backgroundPermission:false, notificationPermission:false, lastUpdate:0, lastError:'', userStopped:false, pendingClear:false};
var locBgRunning=false, locBgBusy=false;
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
  return 'Opt-in. Shares this phone\'s location for the family TV map. '+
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
        locMsg='In Android settings choose Permissions > Location > Allow all the time, then come back to Chore Stars. Sharing stays on while the app is open meanwhile.';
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
  var c=pos.coords||{};
  var payload={lat:c.latitude, lon:c.longitude, accuracy:c.accuracy||0, sharing:true, name:(state&&state.clara&&state.clara.name)?state.clara.name:'Clara'};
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
  locBusy=true;
  locStatus='asking';
  locMsg='Waiting for Android location permission...';
  if(tab==='family') render();
  navigator.geolocation.getCurrentPosition(function(pos){
    locBusy=false;
    locSharing=true;
    locPermission='granted';
    try { localStorage.setItem('fh_loc_share','1'); } catch(e){}
    saveLocationPos(pos);
    locStatus='on';
    locMsg='Sharing ON. Updated just now.';
    startLocTimer();
    toast('Location sharing on');
    if(tab==='family') render();
    if(locBgSupported() && live && FB && FB.nativeLocationConfig && FB.nativeLocationConfig()){
      startBackgroundFlow({quiet:true});
    }
  }, function(err){
    console.warn('location error', err);
    locBusy=false;
    locSharing=false;
    clearSavedLocationShare();
    if(err && err.code===1) locPermission='denied';
    locStatus=(err && err.code===1)?'denied':(err && err.code===2?'gps-off':'error');
    locMsg=locationErrText(err);
    toast(locMsg);
    refreshLocPermission();
    if(tab==='family') render();
  }, {enableHighAccuracy:true, timeout:15000, maximumAge:60000});
}
function stopLocationSharing(){
  locSharing=false; locBusy=false; locStatus='off'; locMsg=''; locBgRunning=false;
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
  opts=opts||{};
  if(!navigator.geolocation) return;
  if(!locSharing && !locBgRunning){ if(!opts.silent) toast('Start sharing first'); return; }
  locBusy=true;
  if(!opts.silent && tab==='family'){ locMsg='Locating...'; applyLocPermissionDom(); }
  navigator.geolocation.getCurrentPosition(function(pos){
    locBusy=false;
    locSharing=true;
    locPermission='granted';
    locStatus='on';
    locMsg=locBgRunning ? ('Sharing ON in the background. Updated ' + new Date().toLocaleTimeString() + ' just now.')
      : ('Sharing ON. Updated ' + new Date().toLocaleTimeString() + '.');
    saveLocationPos(pos);
    if(tab==='family') render();
    if(!opts.silent) toast('Location updated');
  }, function(err){
    console.warn('location error', err);
    locBusy=false;
    var txt=locationErrText(err);
    if(err && err.code===1){
      locSharing=false; locStatus='denied'; locPermission='denied'; locBgRunning=false;
      clearSavedLocationShare(); stopLocTimer();
      var P=window.FamilyHubPermissions;
      if(P && P.backgroundSupported && P.backgroundSupported() && P.stopBackgroundLocation) P.stopBackgroundLocation().catch(function(){});
    } else if(err && err.code===2){
      locStatus='gps-off';
    } else {
      locStatus='error';
    }
    locMsg=txt;
    refreshLocPermission();
    if(tab==='family') render();
    if(!opts.silent) toast(txt);
  }, {enableHighAccuracy:true, timeout:15000, maximumAge:60000});
}
function restoreLocationSharing(){
  var on=savedLocationShareWanted();
  var bgOn=savedBackgroundWanted();
  var P=window.FamilyHubPermissions;
  if(!on && !bgOn){ syncNativeLocationStatus(); return; }
  if(locBgSupported() && P.locationStatus){
    P.locationStatus().then(function(st){
      applyNativeLocationStatus(st);
      if(st && st.running){ if(tab==='family') render(); return; }
      if(st && st.userStopped){ if(tab==='family') render(); return; }
      if(bgOn && live && FB && FB.nativeLocationConfig && FB.nativeLocationConfig()){
        return startBackgroundFlow({quiet:true}).then(function(res){
          if(res && res.started){ if(tab==='family') render(); return; }
          if(!locSharing && on){
            locSharing=true; locStatus='waiting';
            locMsg='Sharing while app is open. Tap Enable background and choose "Allow all the time" to keep sharing when closed.';
            startLocTimer(); pushLocationOnce({silent:true});
          }
          if(tab==='family') render();
        });
      }
      if(on && !locSharing){
        locSharing=true; locStatus='waiting'; locMsg='Restoring location sharing...';
        startLocTimer(); pushLocationOnce({silent:true});
      }
      if(tab==='family') render();
    }).catch(function(){
      if(on && !locSharing){
        locSharing=true; locStatus='waiting'; locMsg='Restoring location sharing...';
        startLocTimer(); pushLocationOnce({silent:true});
      }
    });
    return;
  }
  if(on && !locSharing){
    locSharing=true; locStatus='waiting'; locMsg='Restoring location sharing...';
    startLocTimer(); pushLocationOnce({silent:true});
  }
}
function startNotify(){
  if(!live || !window.FamilyHubNotify) return;
  window.FamilyHubNotify.start({
    onTap:function(t){ if(t){ tab=t; render(); } },
    register:function(token, platform){ return (FB && FB.registerDevice) ? FB.registerDevice(token, platform) : null; },
    onStatus:function(st){ applyNotifyStatusDom(st); }
  });
}
function applyNotifyStatusDom(st){
  if(!st) return;
  var N=window.FamilyHubNotify;
  var el=document.getElementById('nt-status');
  if(el && N && N.statusText) el.textContent=N.statusText(st);
  var perm=document.getElementById('nt-perm');
  var strong=perm ? perm.querySelector('strong') : null;
  if(strong) strong.textContent = st.permission==='granted' ? 'Granted' : (st.permission==='denied' ? 'Blocked' : 'Not granted yet');
  var allow=document.getElementById('nt-allow');
  if(allow) allow.style.display = (st.native && st.permission!=='granted') ? '' : 'none';
}
function refreshNotifyStatusDom(){
  var N=window.FamilyHubNotify;
  if(!N || !N.refresh) return;
  N.refresh().then(function(st){ applyNotifyStatusDom(st); });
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
  if(locSharing || locBgRunning) stopLocationSharing();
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
function claraNotifyCard(){
  var N=window.FamilyHubNotify;
  var native=!!(N && N.supported && N.supported());
  var st=(N && N.status) ? N.status() : { native:native, permission:'unknown', hasToken:false, registered:false };
  var statusTxt=(N && N.statusText) ? N.statusText(st) : 'Not in the phone app - pushes open in the installed Chore Stars app.';
  var permTxt = st.permission==='granted' ? 'Granted' : (st.permission==='denied' ? 'Blocked' : 'Not granted yet');
  var permButtons = native
    ? '<div class="chips" style="margin-top:10px">'+
      (st.permission!=='granted' ? '<button class="btn btn-accent" id="nt-allow">Allow notifications</button>' : '')+
      '<button class="btn btn-soft" id="nt-open-settings">Open notification settings</button>'+
      '<button class="btn btn-soft" id="nt-test">Send test push</button>'+
      '</div>'
    : '';
  return '<div class="card" id="clara-notify-card"><div class="title">🔔 Notifications</div>'+
    '<div class="meta">Get a notification when Mom or Dad approves a chore or reward, and when chores are due.</div>'+
    (native ? '<div class="meta" id="nt-perm" style="margin-top:8px">Notifications permission: <strong>'+esc(permTxt)+'</strong></div>' : '')+
    permButtons+
    '<div class="meta" id="nt-status" style="margin-top:8px">'+esc(statusTxt)+'</div></div>';
}
function viewFamily(){
  app.innerHTML='<h1>My family</h1>'+state.members.filter(function(m){return m.role!=='tv';}).map(function(m){
    return '<div class="card"><div class="row"><div class="chip">'+m.avatar+'</div><div class="grow">'+
    '<div class="title">'+esc(m.name)+'</div><div class="meta">'+(m.role==='parent'?'Parent':'That\'s me!')+
    '</div></div></div></div>';
  }).join('')+'<div class="card"><div class="meta">Theme and background are set by Mom & Dad and show up here automatically ✨</div></div>'+
  claraNotifyCard()+
  '<div class="card" id="loc-card"><div class="title">Phone location sharing (TV map)</div>'+
  '<div class="meta">'+esc(locHelpText())+'</div>'+
  '<div class="row" style="margin-top:10px"><span class="pill" id="loc-pill">'+esc(locPillText())+'</span></div>'+
  '<div class="meta" style="margin-top:8px">Location permission: <strong id="loc-perm">'+esc(locPermLabel())+'</strong></div>'+
  '<div class="meta" style="margin-top:6px">Background sharing: <strong id="loc-bg-status">'+esc(locBgLabel())+'</strong></div>'+
  '<div class="meta" id="loc-status" style="margin-top:6px">'+esc(locMsg || locHelpText())+'</div>'+
  '<div class="chips" style="margin-top:10px"><button class="btn '+(locSharing?'btn-soft':'btn-accent')+'" id="loc-share-start">Start sharing</button>'+
  '<button class="btn btn-soft" id="loc-share-stop">Stop sharing</button><button class="btn btn-accent" id="loc-bg-enable">Enable background</button>'+
  '<button class="btn btn-soft" id="loc-share-now">Update now</button>'+
  '<button class="btn btn-soft" id="loc-open-settings">Location settings</button></div></div>'+
  '<div class="card"><div class="meta">Updates arrive automatically when you reopen the app.</div>'+
  '<button class="btn btn-soft btn-sm" id="check-updates" style="margin-top:10px">Check for updates</button></div>'+
  (live?'<div class="card"><div class="meta">Signed in as '+esc((liveUser&&liveUser.email)||'')+' · live sync</div>'+
    '<button class="btn btn-soft" id="sign-out" style="margin-top:10px">Sign out</button></div>':'');
  var so=document.getElementById('sign-out');
  if(so)so.onclick=signOutNow;
  var allow=document.getElementById('nt-allow');
  if(allow) allow.onclick=function(){
    if(!live){ toast('Notifications work in the installed phone app'); return; }
    var N=window.FamilyHubNotify;
    if(!N || !N.requestPermission){ toast('Allow notifications in Android settings for Chore Stars'); return; }
    allow.disabled=true;
    N.requestPermission().then(function(st){
      applyNotifyStatusDom(st);
      toast(st.permission==='granted' ? 'Notifications allowed 🔔' : 'Notifications are still blocked. Tap Open notification settings to allow them.');
      if(tab==='family') render();
    });
  };
  var openNt=document.getElementById('nt-open-settings');
  if(openNt) openNt.onclick=function(){
    var P=window.FamilyHubPermissions;
    if(!P || !P.openNotificationSettings){ toast('Open Android Settings > Apps > Chore Stars > Notifications'); return; }
    P.openNotificationSettings().then(function(ok){
      if(!ok){ toast('Open Android Settings > Apps > Chore Stars > Notifications'); return; }
      P.onReturn(function(){ refreshNotifyStatusDom(); if(tab==='family') render(); });
    });
  };
  var testBtn=document.getElementById('nt-test');
  if(testBtn) testBtn.onclick=function(){
    if(!live){ toast('Push notifications work in the installed phone app'); return; }
    testBtn.disabled=true;
    FB.notify('test',{}).then(function(r){
      testBtn.disabled=false;
      if(r && r.ok){
        if(r.sent) toast('Test push sent to this phone 🔔');
        else if(r.failed) toast('Push failed to deliver to '+r.failed+' phone'+(r.failed===1?'':'s')+'. Check notifications are allowed on this phone.');
        else toast('Worker reached - this phone is not registered yet');
      } else toast((r && r.error) || 'Notifications worker is not set up yet');
    }).catch(function(){ testBtn.disabled=false; toast('Could not reach notifications worker'); });
  };
  var ls=document.getElementById('loc-share-start'); if(ls) ls.onclick=startLocationSharing;
  var lx=document.getElementById('loc-share-stop'); if(lx) lx.onclick=stopLocationSharing;
  var lb=document.getElementById('loc-bg-enable'); if(lb) lb.onclick=enableBackgroundLocation;
  var ln=document.getElementById('loc-share-now'); if(ln) ln.onclick=function(){ pushLocationOnce(); };
  var lo=document.getElementById('loc-open-settings'); if(lo) lo.onclick=function(){
    var P=window.FamilyHubPermissions;
    if(!P){ toast('Open Android Settings > Location to allow location for Chore Stars'); return; }
    var open = locStatus==='denied' ? P.openAppSettings() : P.openLocationSettings();
    open.then(function(ok){
      if(!ok){ toast('Open Android Settings > Location to allow location for Chore Stars'); return; }
      P.onReturn(function(){ refreshLocPermission(); if(tab==='family') render(); });
    });
  };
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
  refreshLocPermission();
  applyLocPermissionDom();
  syncNativeLocationStatus();
  refreshNotifyStatusDom();
}
loadMonsterCatalog();
if(live){
  startLive();
}else{
  FH.onExternalChange(function(s){state=s;render();});
  render();
}
})();
