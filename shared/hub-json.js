/* Build the TV hub JSON document (Roku reads this later via DATA_URL).
   Pure: takes app state + calendar events (from CALENDAR_WORKER_URL) and
   returns a display-only hub document. NO dollar values ever go on TV. */
(function (global) {
  'use strict';
  var CAL = global.FamilyHubCalendar || (typeof require === 'function' ? require('./calendar.js') : null);
  var GRID = global.FamilyHubGrid || (typeof require === 'function' ? require('./grid.js') : null);
  var FH = global.FamilyHub || (typeof require === 'function' ? require('./core.js') : null);

  /* One page in the TV snapshot: id/name/type + layout (10x7 grid entries)
     and widgets kept in sync with the layout order (= draw order). */
  function pageSnapshot(p) {
    p = p || {};
    var layout = [];
    if (GRID) layout = GRID.layoutForPage(p);
    else if (Array.isArray(p.layout)) layout = p.layout.slice();
    var widgets = layout.length ? GRID.widgetsOf(layout) : (Array.isArray(p.widgets) ? p.widgets.slice() : []);
    return {
      id: p.id || '', name: p.name || '', type: p.type || 'widgets',
      widgets: widgets,
      layout: layout.map(function (e) { return { widget: e.widget, col: e.col, row: e.row, w: e.w, h: e.h }; })
    };
  }

  function hexToRoku(hex, fallback) {
    var h = String(hex == null ? '' : hex).trim();
    if (/^0x[0-9a-fA-F]{8}$/.test(h)) return '0x' + h.slice(2).toUpperCase();
    if (/^0x[0-9a-fA-F]{6}$/.test(h)) return '0x' + h.slice(2).toUpperCase() + 'FF';
    var m = h.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
    if (!m) return fallback || '0x123524FF';
    var v = m[1];
    if (v.length === 3) v = v[0] + v[0] + v[1] + v[1] + v[2] + v[2];
    return '0x' + v.toUpperCase() + 'FF';
  }

  function parseHourLabel(label, fallback) {
    var m = String(label == null ? '' : label).match(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?/i);
    if (!m) return fallback;
    var h = Number(m[1]);
    var ap = (m[3] || '').toUpperCase();
    if (ap === 'PM' && h < 12) h += 12;
    if (ap === 'AM' && h === 12) h = 0;
    if (!ap && h >= 0 && h < 24) return h;
    return Math.max(0, Math.min(23, h));
  }

  function tvSafeUrl(u) {
    return typeof u === 'string' && /^https?:\/\//i.test(u.trim()) ? u.trim() : '';
  }

  function calendarLines(events, limit) {
    if (CAL) return CAL.calendarLines(events, limit);
    return (events || []).slice(0, limit || 60).map(function (e) {
      return String((e && e.title) || 'Untitled') + ' - ' + String((e && e.when) || (e && e.start) || '');
    });
  }

  /* TV-safe countdown timers: id/title/icon/targetAt only, max 12.
     Never includes dollar values or anything outside the whitelist. */
  function tvTimers(raw) {
    var list = [];
    if (FH && FH.normalizeTimers) {
      list = FH.normalizeTimers(raw);
    } else if (Array.isArray(raw)) {
      raw.forEach(function (t) {
        if (!t || typeof t !== 'object' || list.length >= 12) return;
        var title = String(t.title == null ? '' : t.title).trim().slice(0, 60);
        var ms = Date.parse(String(t.targetAt || ''));
        if (!title || !isFinite(ms)) return;
        list.push({
          id: String(t.id || ('timer-' + (list.length + 1))).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60),
          title: title,
          icon: String(t.icon == null ? '' : t.icon).trim().slice(0, 8) || '⏳',
          targetAt: new Date(ms).toISOString()
        });
      });
    }
    return list.map(function (t) {
      return { id: t.id, title: t.title, icon: t.icon, targetAt: t.targetAt };
    });
  }

  function buildHubJson(state, calendarEvents, opts) {
    opts = opts || {};
    state = state || {};
    var theme = state.theme || {};
    var bg = theme.background || {};
    var bgImage = (bg.type === 'image') ? tvSafeUrl(bg.value) : '';
    var hub = state.hub || {};
    var pages = Array.isArray(hub.pages) ? hub.pages.filter(function (p) { return p && p.id; }) : [];
    if (!pages.length) {
      var seedHub = (FH && FH.seedState) ? FH.seedState().hub : null;
      if (seedHub && Array.isArray(seedHub.pages)) pages = seedHub.pages;
    }
    if (!pages.length) pages = [{ id: 'main', name: 'Main hub', type: 'widgets', widgets: [] }];
    var page = pages.find(function (p) { return p.id === hub.currentPageId; }) || pages[0];
    var pageOut = pageSnapshot(page);
    var pagesOut = pages.map(pageSnapshot);

    var waiting = {};
    (state.submissions || []).forEach(function (s) {
      if (s && s.status === 'waiting' && s.choreId) waiting[s.choreId] = true;
    });
    var chores = (state.chores || []).filter(function (c) { return c && c.active !== false; }).map(function (c) {
      return String(c.title || 'Chore') + (waiting[c.id] ? ' (waiting to rate)' : '');
    });

    var slideshow = hub.slideshow || {};
    var photos = (Array.isArray(slideshow.photos) ? slideshow.photos : []).filter(function (p) {
      return tvSafeUrl(p) !== '';
    });
    var nd = hub.nightDim || {};
    var calEvents = Array.isArray(calendarEvents) ? calendarEvents : [];
    var lines = calendarLines(calEvents, opts.calendarLimit || 60);
    var calEventObjs = calEvents.slice(0, opts.calendarLimit || 60).map(function(e){
      return {
        title: String((e&&e.title)||'Untitled').slice(0,160),
        start: String((e&&e.start)||'').slice(0,40),
        end: String((e&&e.end)||'').slice(0,40),
        allDay: !!(e&&e.allDay),
        when: String((e&&e.when)||'').slice(0,120)
      };
    });
    var generatedAt = opts.now != null ? new Date(opts.now).toISOString() : new Date().toISOString();
    var locationLines = [];
    var locationMarkers = [];
    try {
      var locs = Array.isArray(state.locations) ? state.locations : [];
      locs.forEach(function(loc){
        if(!loc || typeof loc!=='object') return;
        if(loc.sharing === false) return;
        var lat = Number(loc.lat), lon = Number(loc.lon);
        if(!isFinite(lat) || !isFinite(lon)) return;
        if(lat < -90 || lat > 90 || lon < -180 || lon > 180) return;
        var name = String(loc.name || 'Family').trim().slice(0,40) || 'Family';
        var updatedAt = Number(loc.updatedAt || 0);
        var ageMin = updatedAt ? Math.max(0, Math.round((Date.now() - updatedAt)/60000)) : null;
        var ageLabel = ageMin==null ? '' : (ageMin < 1 ? 'just now' : (ageMin < 60 ? ageMin+' min ago' : (Math.round(ageMin/60)+' hr ago')));
        var line = name + (ageLabel ? ' — ' + ageLabel : '') + ' (' + lat.toFixed(4) + ', ' + lon.toFixed(4) + ')';
        locationLines.push(line);
        locationMarkers.push({ name:name, lat:lat, lon:lon, updatedAt:updatedAt || 0, ageLabel:ageLabel });
      });
    } catch(e) { locationLines=[]; locationMarkers=[]; }
    var mapUrl = '';
    try {
      if(locationMarkers.length){
        var centerLat = locationMarkers.reduce(function(a,m){return a+m.lat;},0)/locationMarkers.length;
        var centerLon = locationMarkers.reduce(function(a,m){return a+m.lon;},0)/locationMarkers.length;
        var markers = locationMarkers.map(function(m,i){
          var colors = ['ol-marker-blue','ol-marker-red','ol-marker-green','ol-marker-gold'];
          return m.lat.toFixed(5)+','+m.lon.toFixed(5)+','+colors[i%colors.length];
        }).join('|');
        mapUrl = 'https://staticmap.openstreetmap.de/staticmap.php?center='+centerLat.toFixed(5)+','+centerLon.toFixed(5)+'&zoom=12&size=640x360&maptype=mapnik&markers='+encodeURIComponent(markers);
      }
    } catch(e) { mapUrl=''; }

    var dinnerLines = [];
    try {
      var meals = (state.meals && typeof state.meals === 'object') ? state.meals : {};
      var daysObj = (meals.days && typeof meals.days === 'object') ? meals.days : {};
      var baseNow = opts.now != null ? new Date(opts.now) : new Date();
      for (var di=0; di<7; di++) {
        var dd = new Date(baseNow.getFullYear(), baseNow.getMonth(), baseNow.getDate()+di);
        var y = dd.getFullYear();
        var mo = String(dd.getMonth()+1); if (mo.length<2) mo='0'+mo;
        var da = String(dd.getDate()); if (da.length<2) da='0'+da;
        var key = y+'-'+mo+'-'+da;
        var day = daysObj[key] || {};
        var label = dd.toLocaleDateString(undefined,{weekday:'short', month:'short', day:'numeric'});
        if (di === 0) {
          var b = day.breakfast ? String(day.breakfast).trim().slice(0,90) : '';
          var l = day.lunch ? String(day.lunch).trim().slice(0,90) : '';
          var dn = day.dinner ? String(day.dinner).trim().slice(0,90) : '';
          var sn = day.snack ? String(day.snack).trim().slice(0,90) : '';
          dinnerLines.push(label + ' (Today)');
          dinnerLines.push('Breakfast: ' + (b || '—'));
          dinnerLines.push('Lunch: ' + (l || '—'));
          dinnerLines.push('Dinner: ' + (dn || '—'));
          if (sn) dinnerLines.push('Snack: ' + sn);
        } else {
          var dinner = day && day.dinner ? String(day.dinner).trim().slice(0,120) : '';
          if (dinner) dinnerLines.push(label + ': ' + dinner);
          else if (di === 1) dinnerLines.push(label + ': No dinner planned');
        }
      }
    } catch(e) { dinnerLines = []; }

    return {
      version: 1,
      generatedAt: generatedAt,
      calendarSource: opts.calendarSource || 'worker',
      calendarUpdatedAt: opts.calendarFetchedAt || '',
      calendar: lines,
      calendarEvents: calEventObjs,
      calendarCount: calEvents.length,
      theme: {
        bg: hexToRoku(theme.bg, '0xE8F3E4FF'),
        bg2: hexToRoku(theme.bg2, '0xF7F3E3FF'),
        card: hexToRoku(theme.card, '0xFFFFFFFF'),
        ink: hexToRoku(theme.ink, '0x123524FF'),
        muted: hexToRoku(theme.muted, '0x6B7D6FFF'),
        accent: hexToRoku(theme.accent, '0xD90429FF'),
        chip: hexToRoku(theme.chip, '0xFDE8ECFF'),
        gold: hexToRoku(theme.gold, '0xFFB703FF'),
        backgroundImage: bgImage,
        backgroundOverlay: Number(bg.overlay) || 0
      },
      currentPage: pageOut.name || 'Main hub',
      currentPageId: pageOut.id || 'main',
      widgets: pageOut.widgets,
      layout: pageOut.layout,
      pages: pagesOut,
      chores: chores,
      claraStars: Number(state.clara && state.clara.stars) || 0,
      shopping: Array.isArray(hub.shopping) ? hub.shopping.slice() : [],
      todo: Array.isArray(hub.shopping) ? hub.shopping.slice() : [],
      weather: (function(w){
        w = w && typeof w==='object' ? w : {};
        var lat = Number(w.lat); var lon = Number(w.lon);
        return {
          label: String(w.label||'').trim().slice(0,60),
          lat: isFinite(lat) ? Math.max(-90, Math.min(90, lat)) : null,
          lon: isFinite(lon) ? Math.max(-180, Math.min(180, lon)) : null,
          units: (String(w.units||'fahrenheit').toLowerCase()==='celsius' ? 'celsius' : 'fahrenheit')
        };
      })(hub.weather),
      timers: tvTimers(state.timers),
      photos: photos,
      slideshow: {
        enabled: !!slideshow.enabled,
        secondsPerPhoto: Number(slideshow.secondsPerPhoto) || 8
      },
      nightDim: {
        enabled: !!nd.enabled,
        start: nd.start || '9:00 PM',
        end: nd.end || '7:00 AM',
        startHour: parseHourLabel(nd.start, 21),
        endHour: parseHourLabel(nd.end, 7)
      },
      dinner: dinnerLines,
      locations: locationLines,
      locationMarkers: locationMarkers.slice(0,10).map(function(m){ return {name:m.name, lat:m.lat, lon:m.lon, updatedAt:m.updatedAt, ageLabel:m.ageLabel}; }),
      locationMapUrl: mapUrl,
      notes: hub.notes || ''
    };
  }

  var api = { buildHubJson: buildHubJson, hexToRoku: hexToRoku, parseHourLabel: parseHourLabel, tvTimers: tvTimers };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.FamilyHubJson = api;
})(typeof window !== 'undefined' ? window : globalThis);
