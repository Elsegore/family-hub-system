/* Family Hub TV grid layout helpers — 10 columns x 7 rows.
   A layout entry is { widget, col, row, w, h }:
     col 0..9 (left cell), row 0..6 (top cell), w 1..10, h 1..7 in cells.
   Entries always stay inside the grid; overlapping IS allowed (later entries
   in the list draw on top on the TV). Pure + shared by the parent app, the
   hub JSON builder and tests. No dollar values (TV display only). */
(function (global) {
  'use strict';
  var COLS = 10, ROWS = 7;
  var CATALOG = [
    { id: 'calendar', label: 'Calendar', w: 5, h: 4 },
    { id: 'planner', label: 'Planner', w: 5, h: 5 },
    { id: 'chores', label: 'Chores', w: 5, h: 4 },
    { id: 'clock', label: 'Clock', w: 3, h: 2 },
    { id: 'stars', label: 'Stars', w: 2, h: 2 },
    { id: 'shopping', label: 'Shopping', w: 3, h: 3 },
    { id: 'todo', label: 'To-Do List', w: 3, h: 3 },
    { id: 'weather', label: 'Weather', w: 4, h: 3 },
    { id: 'dinner', label: 'Meal Plan', w: 4, h: 4 },
    { id: 'locations', label: 'Phone Locations', w: 5, h: 4 },
    { id: 'countdown', label: 'Countdown', w: 3, h: 3 },
    { id: 'notes', label: 'Notes', w: 2, h: 3 }
  ];
  var DEFAULT_MAIN_LAYOUT = [
    { widget: 'calendar', col: 0, row: 0, w: 4, h: 4 },
    { widget: 'chores', col: 4, row: 0, w: 4, h: 4 },
    { widget: 'clock', col: 8, row: 0, w: 2, h: 2 },
    { widget: 'stars', col: 8, row: 2, w: 2, h: 2 },
    { widget: 'notes', col: 0, row: 4, w: 2, h: 3 },
    { widget: 'countdown', col: 2, row: 4, w: 3, h: 3 },
    { widget: 'shopping', col: 5, row: 4, w: 5, h: 3 }
  ];

  function clamp(n, lo, hi) {
    n = Number(n);
    if (!isFinite(n)) n = lo;
    n = Math.round(n);
    return Math.max(lo, Math.min(hi, n));
  }
  function catalogEntry(id) {
    for (var i = 0; i < CATALOG.length; i++) if (CATALOG[i].id === id) return CATALOG[i];
    return null;
  }
  function isWidgetId(id) { return !!catalogEntry(id); }
  function labelFor(id) { var e = catalogEntry(id); return e ? e.label : String(id || ''); }
  function cloneEntry(e) { return { widget: e.widget, col: e.col, row: e.row, w: e.w, h: e.h }; }
  function clampEntry(e) {
    if (!e || !isWidgetId(e.widget)) return null;
    var col = clamp(e.col, 0, COLS - 1);
    var row = clamp(e.row, 0, ROWS - 1);
    var w = clamp(e.w, 1, COLS - col);
    var h = clamp(e.h, 1, ROWS - row);
    return { widget: e.widget, col: col, row: row, w: w, h: h };
  }

  /* Whitelist + clamp raw layout entries. Unknown/duplicate widgets dropped,
     max 12 entries; order kept (= draw order, last on top). */
  function sanitizeLayout(raw, maxItems) {
    var out = [], seen = {};
    if (!Array.isArray(raw)) return out;
    var max = maxItems || 12;
    for (var i = 0; i < raw.length && out.length < max; i++) {
      var r = raw[i];
      if (!r || typeof r !== 'object') continue;
      var id = String(r.widget || r.id || r.type || '').trim().toLowerCase();
      if (!isWidgetId(id) || seen[id]) continue;
      var e = clampEntry({ widget: id, col: r.col, row: r.row, w: r.w, h: r.h });
      if (!e) continue;
      seen[id] = true;
      out.push(e);
    }
    return out;
  }

  function overlaps(a, b) {
    return !(a.col >= b.col + b.w || b.col >= a.col + a.w ||
             a.row >= b.row + b.h || b.row >= a.row + a.h);
  }
  function anyOverlap(layout, cand, ignoreWidget) {
    for (var i = 0; i < layout.length; i++) {
      if (ignoreWidget && layout[i].widget === ignoreWidget) continue;
      if (overlaps(cand, layout[i])) return true;
    }
    return false;
  }
  function firstFit(layout, w, h) {
    for (var row = 0; row <= ROWS - h; row++) {
      for (var col = 0; col <= COLS - w; col++) {
        var cand = { col: col, row: row, w: w, h: h };
        if (!anyOverlap(layout, cand)) return { col: col, row: row };
      }
    }
    return null;
  }

  function supportedWidgets(widgets, opts) {
    opts = opts || {};
    var out = [], seen = {};
    (Array.isArray(widgets) ? widgets : []).forEach(function (w) {
      var k = String(w || '').trim().toLowerCase();
      if (isWidgetId(k) && !seen[k]) { seen[k] = true; out.push(k); }
    });
    if (opts.ensureClock && !seen.clock) out.push('clock');
    return out;
  }

  /* Default layout for a widget list: pack each widget at its default size
     into the first free spot, row by row. Always stays in bounds. */
  function packLayout(widgets, opts) {
    var out = [];
    supportedWidgets(widgets, opts).forEach(function (k) {
      var sz = catalogEntry(k);
      var spot = firstFit(out, sz.w, sz.h) || { col: 0, row: 0 };
      out.push({ widget: k, col: spot.col, row: spot.row, w: Math.min(sz.w, COLS), h: Math.min(sz.h, ROWS) });
    });
    return out;
  }

  /* Layout for a page: saved layout if valid, else a default packed layout
     from page.widgets (legacy pages get Clock added on the main page). */
  function layoutForPage(page, opts) {
    page = page || {};
    opts = opts || {};
    var hasLayout = Array.isArray(page.layout);
    if (hasLayout) return sanitizeLayout(page.layout);
    var ensureClock = opts.ensureClock != null ? opts.ensureClock : (page.id === 'main');
    return packLayout(page.widgets, { ensureClock: ensureClock });
  }

  function defaultMainLayout() { return DEFAULT_MAIN_LAYOUT.map(cloneEntry); }

  /* ---------- editor operations (return new layout arrays) ---------- */
  function addWidget(layout, widget, at) {
    if (!isWidgetId(widget)) return null;
    var cur = sanitizeLayout(layout);
    for (var i = 0; i < cur.length; i++) if (cur[i].widget === widget) return null;
    var sz = catalogEntry(widget);
    var spot = at ? { col: at.col, row: at.row } : (firstFit(cur, sz.w, sz.h) || { col: 0, row: 0 });
    cur.push({ widget: widget, col: spot.col, row: spot.row, w: sz.w, h: sz.h });
    return cur.map(function (e) { return clampEntry(e); });
  }
  function removeWidget(layout, widget) {
    return sanitizeLayout(layout).filter(function (e) { return e.widget !== widget; });
  }
  function bringToFront(layout, widget) {
    var cur = sanitizeLayout(layout), hit = null, rest = [];
    cur.forEach(function (e) { if (e.widget === widget) hit = e; else rest.push(e); });
    if (!hit) return cur;
    rest.push(hit);
    return rest;
  }
  function moveWidget(layout, widget, col, row) {
    var cur = sanitizeLayout(layout);
    for (var i = 0; i < cur.length; i++) {
      if (cur[i].widget !== widget) continue;
      var e = cur[i];
      cur[i] = { widget: e.widget, col: clamp(col, 0, COLS - e.w), row: clamp(row, 0, ROWS - e.h), w: e.w, h: e.h };
      return cur;
    }
    return cur;
  }
  function resizeWidget(layout, widget, w, h) {
    var cur = sanitizeLayout(layout);
    for (var i = 0; i < cur.length; i++) {
      if (cur[i].widget !== widget) continue;
      var e = cur[i];
      cur[i] = { widget: e.widget, col: e.col, row: e.row, w: clamp(w, 1, COLS - e.col), h: clamp(h, 1, ROWS - e.row) };
      return cur;
    }
    return cur;
  }
  function widgetsOf(layout) { return (layout || []).map(function (e) { return e.widget; }); }

  var api = {
    COLS: COLS, ROWS: ROWS, CATALOG: CATALOG, DEFAULT_MAIN_LAYOUT: DEFAULT_MAIN_LAYOUT,
    catalogEntry: catalogEntry, isWidgetId: isWidgetId, labelFor: labelFor, clamp: clamp,
    clampEntry: clampEntry, sanitizeLayout: sanitizeLayout, overlaps: overlaps, anyOverlap: anyOverlap,
    firstFit: firstFit, packLayout: packLayout, layoutForPage: layoutForPage, defaultMainLayout: defaultMainLayout,
    addWidget: addWidget, removeWidget: removeWidget, bringToFront: bringToFront,
    moveWidget: moveWidget, resizeWidget: resizeWidget, widgetsOf: widgetsOf
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.FamilyHubGrid = api;
})(typeof window !== 'undefined' ? window : globalThis);
