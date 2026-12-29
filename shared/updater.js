/* Auto-update helper shared by the parent + Clara apps.
   Web (hosted on Firebase Hosting): checks ./version.json when the app comes
   back to the foreground and reloads if a newer web deploy is live. No APK
   install needed for web edits.
   Native shell (Capacitor): reads /updates.json on Hosting; if a newer shell
   APK is published, shows an "Update available" banner that downloads it
   (SHA-256 verified) and opens Android's one-tap installer.
   Never contains secrets or dollar values. */
(function () {
  'use strict';
  var nativePlatform = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  var appKey = /\/clara(\/|$)/.test(window.location.pathname) ? 'clara' : 'parent';
  var siteBase = new URL('../', window.location.href).href;
  var webVersion = null, webReady = false, lastWebCheck = 0, hiddenAt = 0;
  var latestEntry = null, nativeInfo = null, banner = null, installing = false, autoChecked = false;

  function plugin() {
    if (!nativePlatform) return null;
    try {
      var C = window.Capacitor;
      return (C.Plugins && C.Plugins.FamilyHubUpdate) || null;
    } catch (e) { return null; }
  }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fetchJson(url) {
    return fetch(url + (url.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }

  /* ---- web freshness: reload when a new deploy is live ---- */
  function isBusy() {
    if (window.fhDragging) return true;
    var ae = document.activeElement;
    if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return true;
    if (banner && /Downloading/.test(banner.textContent || '')) return true;
    return false;
  }
  function checkWeb(allowReload) {
    if (!webReady || document.hidden || !allowReload) return;
    if (Date.now() - lastWebCheck < 4000) return;
    lastWebCheck = Date.now();
    fetchJson('version.json').then(function (d) {
      if (d && d.version && String(d.version) !== webVersion && !isBusy()) window.location.reload();
    }).catch(function () {});
  }
  function initWeb() {
    if (!/^https?:$/.test(window.location.protocol)) return;
    fetchJson('version.json').then(function (d) {
      if (d && d.version) { webVersion = String(d.version); webReady = true; }
    }).catch(function () {});
    function onVisible() {
      if (document.hidden) { hiddenAt = Date.now(); return; }
      var away = hiddenAt ? Date.now() - hiddenAt : 0;
      if (away >= 8000) checkWeb(true);
    }
    document.addEventListener('visibilitychange', onVisible);
    document.addEventListener('resume', function () {
      var away = hiddenAt ? Date.now() - hiddenAt : 0;
      if (away >= 8000) checkWeb(true);
    });
    window.addEventListener('focus', function () { checkWeb(false); });
    setInterval(function () { checkWeb(true); }, 5 * 60 * 1000);
  }

  /* ---- native shell APK updates ---- */
  function checkNative() {
    var P = plugin();
    if (!P || !P.getInfo || !nativeInfo) return Promise.resolve({ status: 'web' });
    return fetchJson(siteBase + 'updates.json').then(function (data) {
      // release-apk.js writes { apps: { parent: {...}, clara: {...} } };
      // keep the flat fallback for older hand-edited files.
      var entry = data && ((data.apps && data.apps[appKey]) || data[appKey]);
      if (entry && entry.apk && Number(entry.versionCode) > Number(nativeInfo.versionCode || 0)) {
        latestEntry = entry;
        return { status: 'update', entry: entry, current: nativeInfo.versionName || '' };
      }
      latestEntry = null;
      return { status: 'current', versionName: nativeInfo.versionName || '' };
    });
  }
  function checkNow() {
    var P = plugin();
    if (!P || !P.getInfo || !nativeInfo) {
      checkWeb(true);
      return Promise.resolve({ status: 'web' });
    }
    return checkNative().then(function (r) {
      if (r.status === 'update') showBanner(r.entry);
      return r;
    });
  }
  function initNative() {
    var P = plugin();
    if (!P || !P.getInfo) return;
    P.getInfo().then(function (info) {
      nativeInfo = info || {};
      if (autoChecked) return;
      autoChecked = true;
      setTimeout(function () {
        checkNative().then(function (r) {
          if (r.status === 'update') showBanner(r.entry);
        }).catch(function () {});
      }, 1200);
    }).catch(function () {});
  }
  function hideBanner() {
    if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
    banner = null;
  }
  function showBanner(entry) {
    hideBanner();
    banner = document.createElement('div');
    banner.id = 'fh-update-banner';
    banner.className = 'update-banner';
    banner.innerHTML =
      '<div class="title">Update available — v' + escapeHtml(entry.versionName || '') + '</div>' +
      (entry.notes ? '<div class="meta">' + escapeHtml(entry.notes) + '</div>' : '') +
      '<div class="update-msg meta"></div>' +
      '<div class="chips">' +
      '<button class="btn btn-accent btn-sm" data-upd-now>Update now</button>' +
      '<button class="btn btn-soft btn-sm" data-upd-later>Later</button></div>';
    document.body.appendChild(banner);
    var msg = banner.querySelector('.update-msg');
    var nowBtn = banner.querySelector('[data-upd-now]');
    banner.querySelector('[data-upd-later]').onclick = hideBanner;
    nowBtn.onclick = function () {
      var P = plugin();
      if (!P || !P.downloadAndInstall) { msg.textContent = 'Updater is not available on this build.'; return; }
      if (installing) return;
      installing = true;
      nowBtn.disabled = true;
      nowBtn.textContent = 'Downloading…';
      msg.textContent = '';
      var url;
      try { url = new URL(entry.apk, siteBase).href; } catch (e) { url = siteBase + entry.apk; }
      P.downloadAndInstall({ url: url, sha256: entry.sha256 || '' }).then(function () {
        installing = false;
        nowBtn.disabled = false;
        nowBtn.textContent = 'Update now';
        msg.textContent = 'Installer opened — tap Install / Update.';
      }).catch(function (err) {
        installing = false;
        nowBtn.disabled = false;
        nowBtn.textContent = 'Update now';
        var m = (err && (err.message || err.errorMessage)) || String(err || '');
        if (/ALLOW_UNKNOWN_SOURCES|install unknown apps/i.test(m)) {
          msg.textContent = "Allow 'Install unknown apps' for this app, then tap Update now again.";
          if (P.openInstallSettings) { try { P.openInstallSettings(); } catch (e) {} }
        } else {
          msg.textContent = m || 'Update failed. Try again.';
        }
      });
    };
  }

  /* Public API. init() is safe to call more than once. */
  function init() { initWeb(); initNative(); }
  window.FamilyHubUpdater = {
    init: init,
    checkNow: checkNow,
    app: appKey,
    isNative: function () { return nativePlatform; },
    webVersion: function () { return webVersion; }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
