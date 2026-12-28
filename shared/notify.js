/* Family Hub push notifications — native shell wrapper (Capacitor).
   Browser + demo mode: safe no-op. Only the installed Android apps (parent +
   Clara) have the Capacitor PushNotifications plugin and receive pushes.
   Tap routing: the FCM data payload carries { tab } so the app can open
   Home / Chores / Monster / Stars / Rewards / Family. */
(function (global) {
  'use strict';

  var started = false, listenerBound = false, onTapCb = null, registerCb = null, lastToken = null;

  function plugin() {
    try {
      if (!global.Capacitor || !global.Capacitor.isNativePlatform || !global.Capacitor.isNativePlatform()) return null;
      return (global.Capacitor.Plugins && global.Capacitor.Plugins.PushNotifications) || null;
    } catch (e) { return null; }
  }

  function supported() { return !!plugin(); }

  function start(opts) {
    opts = opts || {};
    if (opts.onTap) onTapCb = opts.onTap;
    if (opts.register) registerCb = opts.register;
    if (started) return Promise.resolve({ started: true });
    var P = plugin();
    if (!P) return Promise.resolve({ started: false, reason: 'native-only' });
    started = true;
    // Bind listeners before asking for permission so a notification tap that
    // cold-starts the app is not missed.
    if (!listenerBound) {
      listenerBound = true;
      P.addListener('registration', function (tok) {
        var token = tok && tok.value;
        if (!token) return;
        lastToken = token;
        var platform = (global.Capacitor.getPlatform && global.Capacitor.getPlatform()) || 'android';
        if (registerCb) {
          try { Promise.resolve(registerCb(token, platform)).catch(function () {}); } catch (e) {}
        }
      });
      P.addListener('registrationError', function (err) {
        if (opts.onError) { try { opts.onError(err); } catch (e) {} }
      });
      P.addListener('pushNotificationActionPerformed', function (action) {
        var data = (action && action.notification && action.notification.data) || {};
        var tab = data.tab || 'home';
        if (onTapCb) { try { onTapCb(tab, data); } catch (e) {} }
      });
    }
    return Promise.resolve()
      .then(function () {
        return P.createChannel({
          id: 'family_hub', name: 'Family Hub',
          description: 'Chores, stars & rewards', importance: 5, visibility: 1, vibration: true
        }).catch(function () {});
      })
      .then(function () { return P.requestPermissions(); })
      .then(function (perm) {
        if (!perm || perm.receive !== 'granted') {
          started = false;
          return { started: false, reason: 'denied' };
        }
        return P.register().then(function () { return { started: true }; });
      })
      .catch(function (e) {
        started = false;
        return { started: false, reason: (e && e.message) || String(e) };
      });
  }

  function onTap(fn) { onTapCb = fn; }
  function token() { return lastToken; }
  function status() {
    return {
      native: !!plugin(),
      started: started,
      hasToken: !!lastToken
    };
  }

  global.FamilyHubNotify = { supported: supported, start: start, onTap: onTap, token: token, status: status };
})(typeof window !== 'undefined' ? window : this);
