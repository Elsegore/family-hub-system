/* Permission helpers shared by the Parent + Clara apps.
   The Android shells register FamilyHubPermissionsPlugin so the "Open
   settings" buttons jump straight to the right Android screen. Browsers get
   a safe false so the caller can show a fallback message. */
(function (global) {
  'use strict';

  function nativePlugin() {
    try {
      if (!global.Capacitor || !global.Capacitor.isNativePlatform || !global.Capacitor.isNativePlatform()) return null;
      return (global.Capacitor.Plugins && global.Capacitor.Plugins.FamilyHubPermissions) || null;
    } catch (e) { return null; }
  }

  function locationPlugin() {
    try {
      if (!global.Capacitor || !global.Capacitor.isNativePlatform || !global.Capacitor.isNativePlatform()) return null;
      return (global.Capacitor.Plugins && global.Capacitor.Plugins.FamilyHubLocation) || null;
    } catch (e) { return null; }
  }

  /* Native Android foreground service bridge (parent + Clara shells).
     Stores the refresh token only in app-private SharedPreferences and posts
     the same Firestore location payload every 5 minutes while the app is
     closed. Browsers get safe null/false values. */
  function locationCall(method, arg) {
    var P = locationPlugin();
    if (!P || !P[method]) return Promise.resolve(null);
    try {
      return Promise.resolve(P[method](arg || {})).catch(function (e) {
        return { error: (e && (e.message || e.errorMessage || e.error)) || String(e) || 'Location service error' };
      });
    } catch (e) {
      return Promise.resolve({ error: (e && (e.message || e.error)) || String(e) });
    }
  }
  function backgroundSupported() { return !!locationPlugin(); }
  function locationStatus() { return locationCall('getStatus'); }
  function startBackgroundLocation(config) { return locationCall('start', config); }
  function stopBackgroundLocation() { return locationCall('stop'); }
  function requestBackgroundLocation() { return locationCall('requestBackgroundLocation'); }

  function call(method) {
    var P = nativePlugin();
    if (!P || !P[method]) return Promise.resolve(false);
    return Promise.resolve(P[method]()).then(function () { return true; }).catch(function () { return false; });
  }

  function openNotificationSettings() { return call('openNotificationSettings'); }
  function openLocationSettings() { return call('openLocationSettings'); }
  function openAppSettings() { return call('openAppSettings'); }

  function checkLocationPermission() {
    try {
      if (global.navigator && global.navigator.permissions && global.navigator.permissions.query) {
        return Promise.resolve(global.navigator.permissions.query({ name: 'geolocation' }))
          .then(function (res) { return (res && res.state) || 'unknown'; })
          .catch(function () { return 'unknown'; });
      }
    } catch (e) {}
    return Promise.resolve('unknown');
  }

  function locationErrorText(err) {
    var code = err && err.code;
    if (code === 1) return 'Location permission is off. Allow location for this app in Android settings, then tap Start sharing again.';
    if (code === 2) return 'Phone location (GPS) is off. Turn on Location, then tap Update now.';
    if (code === 3) return 'Location timed out. Move somewhere with a clearer view and tap Update now.';
    return 'Could not get this phone\'s location. Check location permission and GPS, then try again.';
  }

  function onReturn(cb) {
    if (typeof cb !== 'function' || typeof document === 'undefined') return;
    function handler() {
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', handler);
      try { cb(); } catch (e) {}
    }
    document.addEventListener('visibilitychange', handler);
  }

  global.FamilyHubPermissions = {
    native: nativePlugin,
    locationPlugin: locationPlugin,
    openNotificationSettings: openNotificationSettings,
    openLocationSettings: openLocationSettings,
    openAppSettings: openAppSettings,
    checkLocationPermission: checkLocationPermission,
    locationErrorText: locationErrorText,
    onReturn: onReturn,
    backgroundSupported: backgroundSupported,
    locationStatus: locationStatus,
    startBackgroundLocation: startBackgroundLocation,
    stopBackgroundLocation: stopBackgroundLocation,
    requestBackgroundLocation: requestBackgroundLocation
  };
})(typeof window !== 'undefined' ? window : this);
