/* Family Hub push notifications — native shell wrapper (Capacitor).
   Browser + demo mode: safe no-op. Only the installed Android apps (parent +
   Clara) have the Capacitor PushNotifications plugin and receive pushes.
   Tap routing: the FCM data payload carries { tab } so the app can open
   Home / Chores / Monster / Stars / Rewards / Family. */
(function (global) {
  'use strict';

  var started = false, listenerBound = false, onTapCb = null, registerCb = null, errorCb = null, statusCb = null;
  var lastToken = null, permission = 'unknown', registered = false, registering = false, registerPending = false, lastError = '', startPromise = null;

  function plugin() {
    try {
      if (!global.Capacitor || !global.Capacitor.isNativePlatform || !global.Capacitor.isNativePlatform()) return null;
      return (global.Capacitor.Plugins && global.Capacitor.Plugins.PushNotifications) || null;
    } catch (e) { return null; }
  }

  function supported() { return !!plugin(); }

  function errText(e) {
    if (!e) return '';
    return e.message || e.errorMessage || e.error || String(e);
  }

  function emitStatus() {
    if (!statusCb) return;
    try { statusCb(status()); } catch (e) {}
  }

  function applyPermission(perm, explicit) {
    var val = perm && (perm.receive || perm.notification || perm);
    if (val && typeof val === 'object') val = val.receive;
    if (typeof val !== 'string') return permission;
    if (val === 'prompt' || val === 'prompt-with-rationale') {
      // checkPermissions() reports "prompt" even after a soft denial on some
      // Android versions; keep the explicit denial until permission is granted.
      if (explicit) permission = 'prompt';
      else if (permission !== 'denied') permission = val;
      return permission;
    }
    if (val === 'granted' || val === 'denied') permission = val;
    return permission;
  }

  function bindListeners(P) {
    if (listenerBound) return;
    listenerBound = true;
    P.addListener('registration', function (tok) {
      var token = tok && tok.value;
      if (!token) return;
      lastToken = token;
      registerPending = false;
      var platform = (global.Capacitor.getPlatform && global.Capacitor.getPlatform()) || 'android';
      if (!registerCb) { emitStatus(); return; }
      registering = true;
      lastError = '';
      emitStatus();
      var saved;
      try { saved = registerCb(token, platform); } catch (e) { saved = Promise.reject(e); }
      Promise.resolve(saved).then(function () {
        registering = false;
        registered = true;
        lastError = '';
        emitStatus();
      }).catch(function (e) {
        registering = false;
        registered = false;
        lastError = errText(e) || 'Could not save this phone for pushes';
        emitStatus();
      });
    });
    P.addListener('registrationError', function (err) {
      registering = false;
      registered = false;
      registerPending = false;
      lastError = errText(err) || 'Push registration failed';
      if (errorCb) { try { errorCb(err); } catch (e) {} }
      emitStatus();
    });
    P.addListener('pushNotificationActionPerformed', function (action) {
      var data = (action && action.notification && action.notification.data) || {};
      var tab = data.tab || 'home';
      if (onTapCb) { try { onTapCb(tab, data); } catch (e) {} }
    });
  }

  function ensureChannel(P) {
    if (!P.createChannel) return Promise.resolve();
    return Promise.resolve(P.createChannel({
      id: 'family_hub', name: 'Family Hub',
      description: 'Chores, stars & rewards', importance: 5, visibility: 1, vibration: true
    })).catch(function () {});
  }

  function registerToken(P) {
    if (!P || !P.register) return Promise.resolve();
    registerPending = true;
    return Promise.resolve(P.register()).catch(function (e) {
      registerPending = false;
      lastError = errText(e) || 'Could not register for pushes';
      emitStatus();
    });
  }

  function checkPermission() {
    var P = plugin();
    if (!P || !P.checkPermissions) return Promise.resolve(permission);
    return Promise.resolve(P.checkPermissions()).then(function (perm) {
      applyPermission(perm, false);
      emitStatus();
      return permission;
    }).catch(function () { return permission; });
  }

  function refresh() {
    return checkPermission().then(function () {
      var P = plugin();
      if (permission === 'granted' && !lastToken && !registerPending) return registerToken(P);
      return null;
    }).then(function () { return status(); });
  }

  function requestPermission() {
    var P = plugin();
    if (!P) return Promise.resolve(status());
    bindListeners(P);
    if (!P.requestPermissions) return refresh();
    return Promise.resolve(P.requestPermissions()).then(function (perm) {
      var val = perm && perm.receive;
      permission = val === 'granted' ? 'granted' : 'denied';
      emitStatus();
      if (permission === 'granted') return registerToken(P).then(function () { return status(); });
      return status();
    }).catch(function (e) {
      lastError = errText(e) || lastError;
      emitStatus();
      return status();
    });
  }

  function start(opts) {
    opts = opts || {};
    if (opts.onTap) onTapCb = opts.onTap;
    if (opts.register) registerCb = opts.register;
    if (opts.onError) errorCb = opts.onError;
    if (opts.onStatus) statusCb = opts.onStatus;
    var P = plugin();
    if (!P) return Promise.resolve({ started: false, reason: 'native-only', permission: permission });
    // Bind listeners before asking for permission so a notification tap that
    // cold-starts the app is not missed.
    bindListeners(P);
    if (startPromise) return startPromise;
    started = true;
    emitStatus();
    startPromise = ensureChannel(P)
      .then(function () {
        if (!P.requestPermissions) return null;
        return Promise.resolve(P.requestPermissions()).then(function (perm) {
          var val = perm && perm.receive;
          permission = val === 'granted' ? 'granted' : 'denied';
          emitStatus();
        }).catch(function (e) {
          lastError = errText(e) || lastError;
          emitStatus();
        });
      })
      .then(function () {
        // Register for the FCM token even if notification permission was denied:
        // the token is stored now so turning notifications back on in Android
        // settings starts delivery without another registration step.
        return registerToken(P);
      })
      .then(function () {
        startPromise = null;
        emitStatus();
        return { started: true, permission: permission };
      })
      .catch(function (e) {
        lastError = errText(e) || lastError;
        startPromise = null;
        emitStatus();
        return { started: false, reason: lastError, permission: permission };
      });
    return startPromise;
  }

  function onTap(fn) { onTapCb = fn; }
  function token() { return lastToken; }
  function status() {
    return {
      native: !!plugin(),
      started: started,
      permission: permission,
      hasToken: !!lastToken,
      registered: registered,
      registering: registering,
      error: lastError || ''
    };
  }
  function statusText(st) {
    st = st || status();
    if (!st.native) return 'Not in the phone app - pushes open in the installed Family Hub / Chore Stars apps. Settings still save for all phones.';
    if (st.permission === 'denied') {
      return (st.hasToken && st.registered)
        ? 'This phone is registered, but notifications are blocked. Tap Open notification settings and allow them.'
        : 'Notifications are blocked on this phone. Tap Open notification settings and allow them.';
    }
    if (st.error) return 'Could not set up pushes: ' + st.error;
    if (st.hasToken && st.registered && st.permission === 'granted') return 'This phone is registered for pushes.';
    if (st.hasToken && st.registering) return 'Saving this phone for pushes...';
    if (st.hasToken && st.permission === 'granted') return 'Push token received - waiting for this phone to finish registering.';
    if (st.hasToken) return 'Allow notifications on this phone to receive pushes.';
    if (st.permission === 'granted') return 'Waiting for the push token...';
    return 'Allow notifications on this phone to receive pushes.';
  }

  global.FamilyHubNotify = {
    supported: supported,
    start: start,
    onTap: onTap,
    token: token,
    status: status,
    statusText: statusText,
    checkPermission: checkPermission,
    refresh: refresh,
    requestPermission: requestPermission
  };
})(typeof window !== 'undefined' ? window : this);
