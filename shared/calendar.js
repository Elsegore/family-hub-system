/* Family Hub calendar client (shared by parent + Clara apps, hub JSON tool).
   Reads CALENDAR_WORKER_URL from shared/firebase-config.js. Only the worker
   knows the Google secret iCal link; this client is read-only and never
   writes to Google Calendar. Works in browsers (window.FamilyHubCalendar)
   and Node (module.exports). No dollar values here. */
(function (global) {
  'use strict';
  var DEFAULT_DAYS = 30;
  var DEFAULT_REFRESH_MS = 5 * 60 * 1000;

  function getConfig(explicit) { return explicit || global.FAMILY_HUB_CONFIG || {}; }

  function workerUrl(config) {
    var u = String((getConfig(config) || {}).CALENDAR_WORKER_URL || '').trim();
    return u.replace(/\/+$/, '');
  }

  function isConfigured(config) { return !!workerUrl(config); }

  function buildUrl(base, days, range) {
    var url = String(base || '').replace(/\/+$/, '');
    var d = Number(days) || DEFAULT_DAYS;
    var q = 'days=' + encodeURIComponent(d);
    if (range && /^\d{4}-\d{2}-\d{2}$/.test(String(range.from || ''))) {
      q += '&from=' + encodeURIComponent(range.from);
    }
    if (range && /^\d{4}-\d{2}-\d{2}$/.test(String(range.to || ''))) {
      q += '&to=' + encodeURIComponent(range.to);
    }
    return url + (url.indexOf('?') === -1 ? '?' : '&') + q;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function parseStartDate(e) {
    var s = String((e && e.start) || '');
    if (e && e.allDay) {
      var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
      return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
    }
    var d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  }

  function dayKey(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function formatDayLabel(date, relativeTo) {
    var d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    var rel = relativeTo ? new Date(relativeTo.getFullYear(), relativeTo.getMonth(), relativeTo.getDate()) : new Date();
    var days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    var label = days[d.getDay()] + ', ' + months[d.getMonth()] + ' ' + d.getDate();
    var same = d.getTime() === rel.getTime();
    if (same) return 'Today - ' + label;
    var tomorrow = new Date(rel.getFullYear(), rel.getMonth(), rel.getDate() + 1);
    if (d.getTime() === tomorrow.getTime()) return 'Tomorrow - ' + label;
    return label;
  }
  function addDays(d, n) {
    var out = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    out.setDate(out.getDate() + n);
    return out;
  }
  function startOfWeek(d) {
    var out = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    out.setDate(out.getDate() - out.getDay());
    return out;
  }
  function weekDates(d) {
    var start = startOfWeek(d), out = [];
    for (var i = 0; i < 7; i++) out.push(addDays(start, i));
    return out;
  }
  /* Month grid (6 or fewer weeks, Sunday-first), month is 0-based. */
  function monthMatrix(year, month) {
    var first = new Date(year, month, 1);
    var last = new Date(year, month + 1, 0);
    var cur = startOfWeek(first), weeks = [], week = [];
    while (cur.getTime() <= last.getTime() || week.length) {
      week.push(new Date(cur.getFullYear(), cur.getMonth(), cur.getDate()));
      if (week.length === 7) { weeks.push(week); week = []; }
      cur = addDays(cur, 1);
      if (week.length === 0 && cur.getTime() > last.getTime()) break;
    }
    return weeks;
  }
  function weekRange(d) {
    var days = weekDates(d);
    return { from: dayKey(days[0]), to: dayKey(days[6]) };
  }
  function monthRange(year, month) {
    var m = monthMatrix(year, month);
    var first = m[0][0], last = m[m.length - 1][6];
    return { from: dayKey(first), to: dayKey(last) };
  }
  function eventsByLocalDate(events) {
    var map = {};
    (events || []).forEach(function (e) {
      var d = parseStartDate(e);
      if (!d) return;
      var k = dayKey(d);
      if (!map[k]) map[k] = [];
      map[k].push(e);
    });
    Object.keys(map).forEach(function (k) {
      map[k].sort(function (a, b) {
        if (!!a.allDay !== !!b.allDay) return a.allDay ? -1 : 1;
        var da = parseStartDate(a), db = parseStartDate(b);
        return (da ? da.getTime() : 0) - (db ? db.getTime() : 0);
      });
    });
    return map;
  }

  function formatWhen(e) {
    var d = parseStartDate(e);
    if (!d) return String((e && e.start) || '');
    var datePart = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    if (e.allDay) return datePart;
    var timePart = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    return datePart + ' · ' + timePart;
  }

  function normalizeEvent(e) {
    e = e || {};
    var allDay = !!e.allDay;
    var out = {
      id: String(e.id || ((e.uid ? e.uid + '@' : '') + (e.start || '') + '|' + (e.title || ''))),
      uid: String(e.uid || ''),
      title: String(e.title || 'Untitled'),
      start: String(e.start || ''),
      end: String(e.end || ''),
      allDay: allDay,
      when: String(e.when || ''),
      location: String(e.location || ''),
      recurring: !!e.recurring
    };
    if (!out.when) out.when = formatWhen(out);
    return out;
  }

  function fetchCalendar(opts) {
    opts = opts || {};
    var config = getConfig(opts.config);
    var base = workerUrl(config);
    if (!base) {
      return Promise.reject(new Error('Calendar is not connected. Set CALENDAR_WORKER_URL in shared/firebase-config.js.'));
    }
    var fetchFn = opts.fetchImpl || (typeof global.fetch === 'function' ? global.fetch.bind(global) : null);
    if (!fetchFn) return Promise.reject(new Error('Fetch is not available on this device.'));
    var days = Number(opts.days) || DEFAULT_DAYS;
    var url = buildUrl(base, days, { from: opts.from, to: opts.to });
    var timeoutMs = opts.timeoutMs == null ? 15000 : Number(opts.timeoutMs);
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl && timeoutMs > 0 ? setTimeout(function () { ctrl.abort(); }, timeoutMs) : null;
    var init = { method: 'GET', headers: { Accept: 'application/json' }, cache: 'no-store' };
    if (ctrl) init.signal = ctrl.signal;

    function cleanup() { if (timer) { clearTimeout(timer); timer = null; } }

    return fetchFn(url, init).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = JSON.parse(text); } catch (e) {}
        if (!res.ok) {
          var msg = (data && data.error) ? data.error : ('Calendar worker returned HTTP ' + res.status + '.');
          throw new Error(msg);
        }
        if (!data || !Array.isArray(data.events)) throw new Error('Calendar worker sent an unexpected response.');
        return {
          events: data.events.map(normalizeEvent),
          fetchedAt: String(data.fetchedAt || new Date().toISOString()),
          windowDays: Number(data.windowDays) || days,
          timezone: String(data.timezone || ''),
          source: 'worker'
        };
      });
    }).catch(function (e) {
      if (e && e.name === 'AbortError') throw new Error('Calendar request timed out. Check the connection and worker URL.');
      throw e;
    }).then(function (result) { cleanup(); return result; }, function (err) { cleanup(); throw err; });
  }

  function groupByDay(events) {
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var groups = [], map = {};
    (events || []).forEach(function (e) {
      var d = parseStartDate(e);
      if (!d) return;
      var key = dayKey(d);
      if (!map[key]) {
        var dayNum = function (x) { return Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) / 86400000; };
        var diff = dayNum(d) - dayNum(today);
        var label;
        if (diff === 0) label = 'Today';
        else if (diff === 1) label = 'Tomorrow';
        else if (diff === -1) label = 'Yesterday';
        else {
          var opts = { weekday: 'short', month: 'short', day: 'numeric' };
          if (d.getFullYear() !== today.getFullYear()) opts.year = 'numeric';
          label = d.toLocaleDateString(undefined, opts);
        }
        map[key] = { key: key, date: d, label: label, events: [] };
        groups.push(map[key]);
      }
      map[key].events.push(e);
    });
    return groups;
  }

  function calendarLines(events, limit) {
    var max = limit == null ? 60 : limit;
    return (events || []).slice(0, max).map(function (e) {
      var n = normalizeEvent(e);
      return n.title + ' - ' + n.when;
    });
  }

  function formatUpdated(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try {
      return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    } catch (e) { return d.toISOString().slice(11, 16); }
  }

  function initialState(config) {
    return {
      status: workerUrl(getConfig(config)) ? 'idle' : 'disabled',
      events: [], fetchedAt: '', error: '', timezone: '', windowDays: DEFAULT_DAYS
    };
  }

  function createClient(opts) {
    opts = opts || {};
    var config = getConfig(opts.config);
    var intervalMs = opts.intervalMs == null ? DEFAULT_REFRESH_MS : Number(opts.intervalMs);
    var state = {
      status: workerUrl(config) ? 'idle' : 'disabled',
      events: [], fetchedAt: '', error: '', timezone: '', windowDays: DEFAULT_DAYS
    };
    var timer = null, inFlight = null, started = false;
    var onVis = null, onOnline = null;

    function getState() {
      return {
        status: state.status, events: state.events.slice(), fetchedAt: state.fetchedAt,
        error: state.error, timezone: state.timezone, windowDays: state.windowDays
      };
    }
    function emit() {
      if (!opts.onChange) return;
      try { opts.onChange(getState()); }
      catch (e) { if (global.console && console.error) console.error(e); }
    }
    function refresh() {
      if (!workerUrl(config)) { state.status = 'disabled'; emit(); return Promise.resolve(getState()); }
      if (inFlight) return inFlight;
      state.status = 'loading'; state.error = ''; emit();
      var p = fetchCalendar({
        config: config, days: opts.days, from: opts.from, to: opts.to,
        fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs
      }).then(function (res) {
        state.status = 'ready';
        state.events = res.events;
        state.fetchedAt = res.fetchedAt;
        state.timezone = res.timezone;
        state.windowDays = res.windowDays;
        state.error = '';
      }, function (e) {
        state.status = 'error';
        state.error = (e && e.message) || String(e);
      }).then(function () {
        inFlight = null;
        emit();
        return getState();
      });
      inFlight = p;
      return p;
    }
    function isStale(maxAgeMs) {
      if (!state.fetchedAt) return true;
      var t = Date.parse(state.fetchedAt);
      if (isNaN(t)) return true;
      var max = maxAgeMs == null ? 60000 : maxAgeMs;
      return (Date.now() - t) > max;
    }
    function start() {
      if (started) return;
      started = true;
      if (!workerUrl(config)) { state.status = 'disabled'; emit(); return; }
      refresh();
      if (intervalMs > 0 && typeof setInterval === 'function') {
        timer = setInterval(function () { refresh(); }, intervalMs);
        if (timer && typeof timer.unref === 'function') timer.unref();
      }
      if (typeof document !== 'undefined' && document.addEventListener) {
        onVis = function () { if (!document.hidden && isStale(60000)) refresh(); };
        document.addEventListener('visibilitychange', onVis);
      }
      if (global.addEventListener) {
        onOnline = function () { refresh(); };
        global.addEventListener('online', onOnline);
      }
    }
    function stop() {
      if (timer) { clearInterval(timer); timer = null; }
      if (onVis && typeof document !== 'undefined' && document.removeEventListener) {
        document.removeEventListener('visibilitychange', onVis);
      }
      if (onOnline && global.removeEventListener) global.removeEventListener('online', onOnline);
      onVis = null; onOnline = null; started = false;
    }

    return { start: start, stop: stop, refresh: refresh, getState: getState, isStale: isStale };
  }

  var api = {
    DEFAULT_DAYS: DEFAULT_DAYS,
    DEFAULT_REFRESH_MS: DEFAULT_REFRESH_MS,
    workerUrl: workerUrl,
    isConfigured: isConfigured,
    buildUrl: buildUrl,
    fetchCalendar: fetchCalendar,
    normalizeEvent: normalizeEvent,
    dayKey: dayKey,
    formatDayLabel: formatDayLabel,
    addDays: addDays,
    startOfWeek: startOfWeek,
    weekDates: weekDates,
    monthMatrix: monthMatrix,
    weekRange: weekRange,
    monthRange: monthRange,
    eventsByLocalDate: eventsByLocalDate,
    groupByDay: groupByDay,
    calendarLines: calendarLines,
    formatWhen: formatWhen,
    formatUpdated: formatUpdated,
    initialState: initialState,
    createClient: createClient
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.FamilyHubCalendar = api;
})(typeof window !== 'undefined' ? window : globalThis);
