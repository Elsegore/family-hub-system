/* Pure iCalendar (RFC 5545) reader + RRULE expander for calendar-worker.
   No network, no DOM, read-only. Expands recurring events into occurrences
   that fall in the next N days (default 30, starting at the start of today),
   or in an explicit YYYY-MM-DD `from`..`to` range (clamped around today for
   month/week calendar grids), and never touches Google Calendar.

   Supported RRULE parts: FREQ (DAILY / WEEKLY / MONTHLY / YEARLY), INTERVAL,
   COUNT, UNTIL, BYDAY (incl. ordinals like 2TU / -1FR), BYMONTHDAY (incl.
   negatives), BYMONTH, BYSETPOS, WKST. EXDATE, RDATE and RECURRENCE-ID
   overrides/cancellations are honoured. Floating times use the calendar's
   X-WR-TIMEZONE (or the worker's DISPLAY_TZ) so DST is handled via Intl. */

const DAY_MS = 86400000;
const MAX_PERIODS = 200000;
const MAX_EVENTS = 200;
const WEEKDAYS = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/* ---------- small civil-date helpers (timezone independent) ---------- */

function pad2(n) { return String(n).padStart(2, '0'); }
function dayNum(y, m, d) { return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS); }
function ymdFromDayNum(n) {
  const dt = new Date(n * DAY_MS);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}
function weekdayOfDayNum(n) { return ((n + 4) % 7 + 7) % 7; } // 0=Sun .. 6=Sat
function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function dateStr(y, m, d) { return y + '-' + pad2(m) + '-' + pad2(d); }
function parseYmd(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
}
function validYmd(s) {
  const p = parseYmd(s);
  if (!p) return null;
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d));
  if (dt.getUTCFullYear() !== p.y || dt.getUTCMonth() !== p.m - 1 || dt.getUTCDate() !== p.d) return null;
  return p;
}
function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

/* ---------- timezone helpers (Intl based, works in Workers + Node) ---------- */

const dtfCache = new Map();

function getFormatter(tz) {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    dtfCache.set(tz, f);
  }
  return f;
}

export function isValidTimeZone(tz) {
  if (!tz) return false;
  try { getFormatter(tz); return true; }
  catch (e) { dtfCache.delete(tz); return false; }
}

export function tzParts(ms, tz) {
  const out = {};
  for (const p of getFormatter(tz).formatToParts(new Date(ms))) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  if (out.hour === 24) out.hour = 0;
  return out;
}

/* Wall-clock time in tz -> UTC milliseconds. Iterates twice so DST offsets
   (including the day a zone changes) settle correctly. */
export function zonedToUtcMs(y, m, d, h, mi, s, tz) {
  if (!tz || tz === 'UTC' || tz === 'Etc/UTC' || !isValidTimeZone(tz)) {
    return Date.UTC(y, m - 1, d, h || 0, mi || 0, s || 0);
  }
  const target = Date.UTC(y, m - 1, d, h || 0, mi || 0, s || 0);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const p = tzParts(guess, tz);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = target - asUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

function startOfDayMs(ms, tz) {
  const p = tzParts(ms, tz);
  return zonedToUtcMs(p.year, p.month, p.day, 0, 0, 0, tz);
}

function cleanTzid(raw) {
  const tz = String(raw || '').trim().replace(/^"|"$/g, '');
  if (isValidTimeZone(tz)) return tz;
  const m = tz.match(/([A-Za-z][A-Za-z0-9_+-]*\/[A-Za-z0-9_+\-]+(?:\/[A-Za-z0-9_+\-]+)?)$/);
  return m && isValidTimeZone(m[1]) ? m[1] : tz;
}

/* ---------- iCalendar line / property parsing ---------- */

function unfoldIcs(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    .replace(/\n[ \t]/g, '');
}

function splitProp(line) {
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuote = !inQuote;
    else if (c === ':' && !inQuote) return [line.slice(0, i), line.slice(i + 1)];
  }
  return [line, ''];
}

function parseNameAndParams(left) {
  const parts = [];
  let cur = '', q = false;
  for (const c of left) {
    if (c === '"') q = !q;
    if (c === ';' && !q) { parts.push(cur); cur = ''; }
    else cur += c;
  }
  parts.push(cur);
  const name = parts.shift().trim().toUpperCase();
  const params = {};
  for (const p of parts) {
    const i = p.indexOf('=');
    if (i > 0) params[p.slice(0, i).trim().toUpperCase()] = p.slice(i + 1).trim().replace(/^"|"$/g, '');
  }
  return { name, params };
}

function unescapeText(s) {
  return String(s || '')
    .replace(/\\([\\,;nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c))
    .replace(/\r/g, '').trim();
}

function parseIcsDate(value, params, defaultTz) {
  const v = String(value || '').trim();
  const isDate = (params && params.VALUE === 'DATE') || /^\d{8}$/.test(v);
  if (isDate) {
    const m = v.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3];
    return { isDate: true, y, m: mo, d, h: 0, mi: 0, s: 0, tzid: '', ms: Date.UTC(y, mo - 1, d), date: dateStr(y, mo, d) };
  }
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3], h = +m[4], mi = +m[5], s = +m[6];
  let tzid;
  if (m[7]) tzid = 'UTC';
  else if (params && params.TZID) tzid = cleanTzid(params.TZID);
  else tzid = defaultTz || 'UTC';
  if (tzid !== 'UTC' && !isValidTimeZone(tzid)) tzid = defaultTz && isValidTimeZone(defaultTz) ? defaultTz : 'UTC';
  return {
    isDate: false, y, m: mo, d, h, mi, s, tzid,
    ms: zonedToUtcMs(y, mo, d, h, mi, s, tzid),
    date: dateStr(y, mo, d)
  };
}

function parseDuration(v) {
  const m = String(v || '').trim().match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  const weeks = +(m[2] || 0), days = +(m[3] || 0), hours = +(m[4] || 0), mins = +(m[5] || 0), secs = +(m[6] || 0);
  return {
    ms: sign * (weeks * 7 * DAY_MS + days * DAY_MS + hours * 3600000 + mins * 60000 + secs * 1000),
    days: sign * (weeks * 7 + days)
  };
}

function parseByDay(s) {
  const m = String(s || '').trim().match(/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/);
  if (!m) return null;
  return { ord: m[1] ? parseInt(m[1], 10) : 0, wd: WEEKDAYS[m[2]] };
}

function parseRRule(value) {
  const out = {
    freq: '', interval: 1, count: null, until: null,
    byday: [], bymonthday: [], bymonth: [], bysetpos: [], wkst: WEEKDAYS.MO
  };
  for (const part of String(value || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim().toUpperCase();
    const v = part.slice(i + 1).trim().toUpperCase();
    if (!v) continue;
    if (k === 'FREQ') out.freq = v;
    else if (k === 'INTERVAL') out.interval = Math.max(1, parseInt(v, 10) || 1);
    else if (k === 'COUNT') out.count = Math.max(0, parseInt(v, 10) || 0);
    else if (k === 'UNTIL') out.until = v;
    else if (k === 'BYDAY') out.byday = v.split(',').map(parseByDay).filter(Boolean);
    else if (k === 'BYMONTHDAY') out.bymonthday = v.split(',').map(Number).filter(n => Number.isInteger(n) && n !== 0);
    else if (k === 'BYMONTH') out.bymonth = v.split(',').map(Number).filter(n => n >= 1 && n <= 12);
    else if (k === 'BYSETPOS') out.bysetpos = v.split(',').map(Number).filter(n => Number.isInteger(n) && n !== 0);
    else if (k === 'WKST' && WEEKDAYS[v] != null) out.wkst = WEEKDAYS[v];
  }
  return out;
}

/* ---------- event properties, duration, candidate-day generation ---------- */

function parseEventProps(lines, defaultTz) {
  const ev = {
    uid: '', summary: '', location: '', status: '',
    dtstart: null, dtend: null, duration: null, rrule: null,
    exdates: [], rdates: [], recurrenceId: null
  };
  for (const line of lines) {
    const [left, value] = splitProp(line);
    const { name, params } = parseNameAndParams(left);
    if (name === 'UID') ev.uid = value.trim();
    else if (name === 'SUMMARY') ev.summary = unescapeText(value).replace(/\s*\n\s*/g, ' ');
    else if (name === 'LOCATION') ev.location = unescapeText(value).replace(/\s*\n\s*/g, ' ');
    else if (name === 'STATUS') ev.status = value.trim().toUpperCase();
    else if (name === 'DTSTART') ev.dtstart = parseIcsDate(value, params, defaultTz);
    else if (name === 'DTEND') ev.dtend = parseIcsDate(value, params, defaultTz);
    else if (name === 'DURATION') ev.duration = parseDuration(value);
    else if (name === 'RRULE') ev.rrule = parseRRule(value);
    else if (name === 'EXDATE') {
      for (const v of value.split(',')) {
        const d = parseIcsDate(v, params, defaultTz);
        if (d) ev.exdates.push(d);
      }
    } else if (name === 'RDATE') {
      for (const v of value.split(',')) {
        const d = parseIcsDate(v.split('/')[0], params, defaultTz);
        if (d) ev.rdates.push(d);
      }
    } else if (name === 'RECURRENCE-ID') {
      ev.recurrenceId = parseIcsDate(value, params, defaultTz);
    }
  }
  return ev;
}

function computeDuration(ev) {
  const s = ev.dtstart;
  if (s.isDate) {
    let days = 1;
    if (ev.dtend && ev.dtend.isDate) days = dayNum(ev.dtend.y, ev.dtend.m, ev.dtend.d) - dayNum(s.y, s.m, s.d);
    else if (ev.dtend) days = Math.round((ev.dtend.ms - s.ms) / DAY_MS) || 1;
    else if (ev.duration && ev.duration.days > 0) days = ev.duration.days;
    return { allDay: true, days: Math.max(1, days), ms: 0 };
  }
  let ms = 0;
  if (ev.dtend) ms = Math.max(0, ev.dtend.ms - s.ms);
  else if (ev.duration) ms = Math.max(0, ev.duration.ms);
  return { allDay: false, days: 0, ms };
}

function parseUntil(raw, dtstart, defaultTz) {
  if (!raw) return null;
  if (/^\d{8}$/.test(raw)) {
    const y = +raw.slice(0, 4), m = +raw.slice(4, 6), d = +raw.slice(6, 8);
    const tzid = dtstart.isDate ? 'UTC' : dtstart.tzid;
    return { date: dateStr(y, m, d), ms: zonedToUtcMs(y, m, d, 23, 59, 59, tzid) };
  }
  const parsed = parseIcsDate(raw, dtstart.isDate ? {} : { TZID: dtstart.tzid }, defaultTz);
  if (!parsed) return null;
  return { date: parsed.date, ms: parsed.isDate ? parsed.ms + DAY_MS - 1000 : parsed.ms };
}

function uniqSorted(nums) {
  return Array.from(new Set(nums)).sort((a, b) => a - b);
}

function applySetPos(cands, setpos) {
  if (!setpos || !setpos.length) return cands;
  const out = [];
  const n = cands.length;
  for (const p of setpos) {
    const idx = p > 0 ? p - 1 : n + p;
    if (idx >= 0 && idx < n && !out.includes(cands[idx])) out.push(cands[idx]);
  }
  return out.sort((a, b) => a - b);
}

function matchesMonthDay(dn, list) {
  const { y, m, d } = ymdFromDayNum(dn);
  const dim = daysInMonth(y, m);
  return list.some(md => (md > 0 ? md : dim + 1 + md) === d);
}

function matchesByDayInMonth(dn, byday, y, m) {
  const wd = weekdayOfDayNum(dn);
  const { d } = ymdFromDayNum(dn);
  const dim = daysInMonth(y, m);
  return byday.some(b => {
    if (b.wd !== wd) return false;
    if (!b.ord) return true;
    const pos = Math.floor((d - 1) / 7) + 1;
    const neg = -(Math.floor((dim - d) / 7) + 1);
    return b.ord === pos || b.ord === neg;
  });
}

function candidatesDaily(dn, rr) {
  const { y, m } = ymdFromDayNum(dn);
  if (rr.bymonth.length && !rr.bymonth.includes(m)) return [];
  if (rr.bymonthday.length && !matchesMonthDay(dn, rr.bymonthday)) return [];
  if (rr.byday.length && !rr.byday.some(b => b.wd === weekdayOfDayNum(dn))) return [];
  return [dn];
}

function candidatesWeekly(weekStartDay, rr, dtstartWd) {
  const wds = rr.byday.length ? rr.byday.map(b => b.wd) : [dtstartWd];
  const out = [];
  for (let i = 0; i < 7; i++) {
    const dn = weekStartDay + i;
    if (!wds.includes(weekdayOfDayNum(dn))) continue;
    const { m } = ymdFromDayNum(dn);
    if (rr.bymonth.length && !rr.bymonth.includes(m)) continue;
    if (rr.bymonthday.length && !matchesMonthDay(dn, rr.bymonthday)) continue;
    out.push(dn);
  }
  return applySetPos(out, rr.bysetpos);
}

function candidatesMonthly(y, m, start, rr) {
  if (rr.bymonth.length && !rr.bymonth.includes(m)) return [];
  const dim = daysInMonth(y, m);
  const monthStart = dayNum(y, m, 1);
  const out = [];
  if (rr.bymonthday.length) {
    for (const md of rr.bymonthday) {
      const d = md > 0 ? md : dim + 1 + md;
      if (d < 1 || d > dim) continue;
      const dn = monthStart + d - 1;
      if (rr.byday.length && !matchesByDayInMonth(dn, rr.byday, y, m)) continue;
      out.push(dn);
    }
  } else if (rr.byday.length) {
    for (let d = 1; d <= dim; d++) {
      const dn = monthStart + d - 1;
      if (matchesByDayInMonth(dn, rr.byday, y, m)) out.push(dn);
    }
  } else if (start.d <= dim) {
    out.push(monthStart + start.d - 1);
  }
  return applySetPos(uniqSorted(out), rr.bysetpos);
}

function candidatesYearly(y, start, rr) {
  const out = [];
  if (rr.bymonth.length) {
    for (const m of rr.bymonth) {
      const dim = daysInMonth(y, m), ms = dayNum(y, m, 1);
      if (rr.bymonthday.length) {
        for (const md of rr.bymonthday) {
          const d = md > 0 ? md : dim + 1 + md;
          if (d < 1 || d > dim) continue;
          const dn = ms + d - 1;
          if (rr.byday.length && !matchesByDayInMonth(dn, rr.byday, y, m)) continue;
          out.push(dn);
        }
      } else if (rr.byday.length) {
        for (let d = 1; d <= dim; d++) {
          const dn = ms + d - 1;
          if (matchesByDayInMonth(dn, rr.byday, y, m)) out.push(dn);
        }
      } else if (start.d <= dim) {
        out.push(dayNum(y, m, start.d));
      }
    }
  } else if (rr.bymonthday.length) {
    const m = start.m, dim = daysInMonth(y, m), ms = dayNum(y, m, 1);
    for (const md of rr.bymonthday) {
      const d = md > 0 ? md : dim + 1 + md;
      if (d < 1 || d > dim) continue;
      const dn = ms + d - 1;
      if (rr.byday.length && !matchesByDayInMonth(dn, rr.byday, y, m)) continue;
      out.push(dn);
    }
  } else if (rr.byday.length) {
    const first = dayNum(y, 1, 1), last = dayNum(y, 12, 31);
    for (const b of rr.byday) {
      if (b.ord > 0) {
        const dn = first + ((b.wd - weekdayOfDayNum(first) + 7) % 7) + (b.ord - 1) * 7;
        if (dn <= last) out.push(dn);
      } else if (b.ord < 0) {
        const dn = last - ((weekdayOfDayNum(last) - b.wd + 7) % 7) + (b.ord + 1) * 7;
        if (dn >= first) out.push(dn);
      } else {
        for (let dn = first + ((b.wd - weekdayOfDayNum(first) + 7) % 7); dn <= last; dn += 7) out.push(dn);
      }
    }
  } else if (start.d <= daysInMonth(y, start.m)) {
    out.push(dayNum(y, start.m, start.d));
  }
  return applySetPos(uniqSorted(out), rr.bysetpos);
}

/* ---------- expansion into occurrences ---------- */

function buildOccurrence(meta, dur, allDay, tzid, y, m, d, h, mi, s, recurring) {
  let startMs, endMs, startOut, endOut, key, localDate;
  if (allDay) {
    const dn = dayNum(y, m, d);
    startMs = dn * DAY_MS;
    endMs = startMs + dur.days * DAY_MS;
    startOut = dateStr(y, m, d);
    const e = ymdFromDayNum(dn + dur.days);
    endOut = dateStr(e.y, e.m, e.d);
    key = 'D:' + startOut;
    localDate = startOut;
  } else {
    startMs = zonedToUtcMs(y, m, d, h, mi, s, tzid);
    endMs = startMs + dur.ms;
    startOut = new Date(startMs).toISOString();
    endOut = new Date(endMs).toISOString();
    key = 'T:' + startMs;
    const p = tzParts(startMs, tzid);
    localDate = dateStr(p.year, p.month, p.day);
  }
  return {
    uid: meta.uid, title: meta.title, location: meta.location,
    allDay, start: startOut, end: endOut, startMs, endMs, key, localDate, recurring, y, m, d
  };
}

function inWindow(occ, durDays, ctx) {
  if (occ.allDay) {
    const s = dayNum(occ.y, occ.m, occ.d);
    return (s + durDays) > ctx.wsDay && s <= ctx.weDay;
  }
  if (occ.endMs > occ.startMs) return occ.endMs > ctx.windowStartMs && occ.startMs < ctx.windowEndMs;
  return occ.startMs >= ctx.windowStartMs && occ.startMs < ctx.windowEndMs;
}

function exKeySet(ev) {
  const keys = new Set(), dates = new Set();
  for (const d of ev.exdates) {
    if (ev.dtstart.isDate) keys.add('D:' + d.date);
    else if (d.isDate) dates.add(d.date);
    else keys.add('T:' + d.ms);
  }
  return { keys, dates };
}

function exceedsUntil(occ, until, allDay) {
  if (!until) return false;
  if (allDay) return occ.localDate > until.date;
  return occ.startMs > until.ms;
}

function addRdates(ev, out, meta, dur, allDay, tzid, ctx, seen) {
  for (const rd of ev.rdates) {
    let occ;
    if (allDay) {
      occ = buildOccurrence(meta, dur, true, '', rd.y, rd.m, rd.d, 0, 0, 0, !!ev.rrule);
    } else if (rd.isDate) {
      const s = ev.dtstart;
      occ = buildOccurrence(meta, dur, false, tzid, rd.y, rd.m, rd.d, s.h, s.mi, s.s, !!ev.rrule);
    } else {
      occ = buildOccurrence(meta, dur, false, rd.tzid || tzid, rd.y, rd.m, rd.d, rd.h, rd.mi, rd.s, !!ev.rrule);
    }
    if (seen.has(occ.key)) continue;
    if (inWindow(occ, dur.days, ctx)) { seen.add(occ.key); out.push(occ); }
  }
}

function expandMaster(ev, ctx) {
  const out = [];
  const start = ev.dtstart;
  const dur = computeDuration(ev);
  const allDay = start.isDate;
  const tzid = allDay ? '' : start.tzid;
  const meta = { uid: ev.uid || '', title: ev.summary || 'Untitled', location: ev.location || '' };
  const startDay = dayNum(start.y, start.m, start.d);
  const startWd = weekdayOfDayNum(startDay);
  const ex = exKeySet(ev);
  const skip = ctx.skipKeys || new Set();
  const seen = new Set();
  const recurring = !!ev.rrule;

  function at(y, m, d) {
    return buildOccurrence(meta, dur, allDay, tzid, y, m, d, allDay ? 0 : start.h, allDay ? 0 : start.mi, allDay ? 0 : start.s, recurring);
  }
  function emit(occ) {
    if (seen.has(occ.key)) return;
    if (recurring && (ex.keys.has(occ.key) || ex.dates.has(occ.localDate))) return;
    if (skip.has(occ.key)) return;
    if (inWindow(occ, dur.days, ctx)) { seen.add(occ.key); out.push(occ); }
  }

  const first = at(start.y, start.m, start.d);
  if (!recurring) {
    if (inWindow(first, dur.days, ctx) && !skip.has(first.key)) { seen.add(first.key); out.push(first); }
    addRdates(ev, out, meta, dur, allDay, tzid, ctx, seen);
    return out;
  }

  const rr = ev.rrule;
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(rr.freq) || rr.count === 0) {
    addRdates(ev, out, meta, dur, allDay, tzid, ctx, seen);
    return out;
  }

  const until = parseUntil(rr.until, start, ctx.displayTz);
  let produced = 1;
  emit(first);
  let stopped = rr.count != null && produced >= rr.count;
  let iterations = 0;
  let periodDay = startDay;
  let weekStart = startDay - ((startWd - rr.wkst + 7) % 7);
  let py = start.y, pm = start.m;
  const maxDay = ctx.weDay + 2;

  while (!stopped && iterations < MAX_PERIODS) {
    let cands = [], periodStartDay = periodDay;
    if (rr.freq === 'DAILY') {
      cands = candidatesDaily(periodDay, rr);
      periodStartDay = periodDay;
    } else if (rr.freq === 'WEEKLY') {
      cands = candidatesWeekly(weekStart, rr, startWd);
      periodStartDay = weekStart;
    } else if (rr.freq === 'MONTHLY') {
      cands = candidatesMonthly(py, pm, start, rr);
      periodStartDay = dayNum(py, pm, 1);
    } else {
      cands = candidatesYearly(py, start, rr);
      periodStartDay = dayNum(py, 1, 1);
    }
    if (periodStartDay > maxDay) break;

    for (const dn of cands) {
      if (dn <= startDay) continue;
      if (dn > maxDay) break;
      const ymd = ymdFromDayNum(dn);
      const occ = at(ymd.y, ymd.m, ymd.d);
      if (exceedsUntil(occ, until, allDay)) { stopped = true; break; }
      produced++;
      emit(occ);
      if (rr.count != null && produced >= rr.count) { stopped = true; break; }
    }
    if (stopped) break;
    iterations++;
    if (rr.freq === 'DAILY') periodDay += rr.interval;
    else if (rr.freq === 'WEEKLY') weekStart += 7 * rr.interval;
    else if (rr.freq === 'MONTHLY') {
      pm += rr.interval;
      while (pm > 12) { pm -= 12; py++; }
    } else py += rr.interval;
  }

  addRdates(ev, out, meta, dur, allDay, tzid, ctx, seen);
  return out;
}

function overrideKey(rid) {
  if (!rid) return '';
  return rid.isDate ? 'D:' + rid.date : 'T:' + rid.ms;
}

function expandOverride(ov, master, ctx) {
  if (!ov.dtstart || ov.status === 'CANCELLED') return [];
  const meta = {
    uid: ov.uid || (master && master.uid) || '',
    title: ov.summary || (master && master.summary) || 'Untitled',
    location: ov.location || (master && master.location) || ''
  };
  const dur = computeDuration(ov);
  const allDay = ov.dtstart.isDate;
  const tzid = allDay ? '' : ov.dtstart.tzid;
  const s = ov.dtstart;
  const occ = buildOccurrence(meta, dur, allDay, tzid, s.y, s.m, s.d,
    allDay ? 0 : s.h, allDay ? 0 : s.mi, allDay ? 0 : s.s, true);
  return inWindow(occ, dur.days, ctx) ? [occ] : [];
}

/* ---------- output formatting ---------- */

function formatTime12(h, mi) {
  const ap = h < 12 ? 'AM' : 'PM';
  return (h % 12 || 12) + ':' + pad2(mi) + ' ' + ap;
}

function formatDateLabel(y, m, d, nowYear, noWeekday) {
  const wd = WD_NAMES[weekdayOfDayNum(dayNum(y, m, d))];
  const yr = y !== nowYear ? ', ' + y : '';
  return (noWeekday ? '' : wd + ', ') + MONTHS[m - 1] + ' ' + d + yr;
}

function formatWhen(occ, displayTz, nowMs) {
  const nowP = tzParts(nowMs, displayTz);
  if (occ.allDay) {
    const s = parseYmd(occ.start), e = parseYmd(occ.end);
    let label = formatDateLabel(s.y, s.m, s.d, nowP.year, false);
    if (e) {
      const endIncl = ymdFromDayNum(dayNum(e.y, e.m, e.d) - 1);
      if (dayNum(endIncl.y, endIncl.m, endIncl.d) > dayNum(s.y, s.m, s.d)) {
        label += ' – ' + formatDateLabel(endIncl.y, endIncl.m, endIncl.d, nowP.year, true);
      }
    }
    return label;
  }
  const p = tzParts(occ.startMs, displayTz);
  const wd = WD_NAMES[weekdayOfDayNum(dayNum(p.year, p.month, p.day))];
  const yr = p.year !== nowP.year ? ', ' + p.year : '';
  return wd + ', ' + MONTHS[p.month - 1] + ' ' + p.day + yr + ' · ' + formatTime12(p.hour, p.minute);
}

function sortKey(occ, displayTz) {
  if (occ.allDay) return occ.start.replace(/-/g, '') + 'T000000';
  const p = tzParts(occ.startMs, displayTz);
  return p.year + pad2(p.month) + pad2(p.day) + 'T' + pad2(p.hour) + pad2(p.minute) + pad2(p.second);
}

/* ---------- public entry point ---------- */

/* parseIcs(icsText, { now, days, from, to, displayTz }) -> { events, timezone, windowDays }
   `now` may be a Date or ms number; tests pass a fixed value.
   `from`/`to` are optional YYYY-MM-DD dates (inclusive, display timezone),
   clamped to 90 days before / 180 days after today so callers can show past
   days in the current month without unbounded expansion. */
export function parseIcs(text, opts = {}) {
  const rawLines = unfoldIcs(text).split('\n');
  let calendarTz = '';
  const rawEvents = [];
  let inEvent = false, depth = 0, buf = [];

  for (const rawLine of rawLines) {
    const line = rawLine.replace(/\r$/, '');
    const up = line.toUpperCase();
    if (!inEvent) {
      if (up === 'BEGIN:VEVENT') { inEvent = true; depth = 1; buf = []; continue; }
      if (up.startsWith('X-WR-TIMEZONE:')) calendarTz = line.slice(line.indexOf(':') + 1).trim();
      continue;
    }
    if (up.startsWith('BEGIN:')) { depth++; continue; }
    if (up.startsWith('END:')) {
      depth--;
      if (depth === 0) { inEvent = false; rawEvents.push(buf); }
      continue;
    }
    if (depth === 1) buf.push(line);
  }

  const nowMs = opts.now instanceof Date ? opts.now.getTime() : (opts.now != null ? Number(opts.now) : Date.now());
  const days = clamp(Number(opts.days) || 30, 1, 90);
  const displayTz = opts.displayTz && isValidTimeZone(opts.displayTz) ? opts.displayTz
    : (calendarTz && isValidTimeZone(calendarTz) ? calendarTz : 'UTC');

  const MAX_BACK_DAYS = 90;
  const MAX_FWD_DAYS = 180;
  const nowP = tzParts(nowMs, displayTz);
  const todayDay = dayNum(nowP.year, nowP.month, nowP.day);
  const fromP = validYmd(opts.from);
  const toP = validYmd(opts.to);
  let windowStartMs, windowEndMs, wsDay, weDay, windowDays = days;
  if (fromP || toP) {
    let fromDn = fromP ? dayNum(fromP.y, fromP.m, fromP.d) : todayDay;
    let toDn = toP ? dayNum(toP.y, toP.m, toP.d) : (fromDn + days - 1);
    fromDn = clamp(fromDn, todayDay - MAX_BACK_DAYS, todayDay + MAX_FWD_DAYS);
    toDn = clamp(toDn, todayDay - MAX_BACK_DAYS, todayDay + MAX_FWD_DAYS);
    if (toDn < fromDn) { const t = fromDn; fromDn = toDn; toDn = t; }
    const f = ymdFromDayNum(fromDn);
    const e = ymdFromDayNum(toDn + 1);
    windowStartMs = zonedToUtcMs(f.y, f.m, f.d, 0, 0, 0, displayTz);
    windowEndMs = zonedToUtcMs(e.y, e.m, e.d, 0, 0, 0, displayTz);
    wsDay = fromDn;
    weDay = toDn;
    windowDays = toDn - fromDn + 1;
  } else {
    windowStartMs = startOfDayMs(nowMs, displayTz);
    windowEndMs = nowMs + days * DAY_MS;
    const wsP = tzParts(windowStartMs, displayTz);
    const weP = tzParts(windowEndMs, displayTz);
    wsDay = dayNum(wsP.year, wsP.month, wsP.day);
    weDay = dayNum(weP.year, weP.month, weP.day);
  }
  const ctx = {
    displayTz, windowStartMs, windowEndMs,
    wsDay, weDay,
    skipKeys: null
  };

  const events = rawEvents.map(lines => parseEventProps(lines, displayTz));
  const groups = new Map();
  const standalone = [];
  events.forEach(ev => {
    if (!ev.uid) { standalone.push({ master: ev, overrides: [] }); return; }
    let g = groups.get(ev.uid);
    if (!g) { g = { master: null, overrides: [] }; groups.set(ev.uid, g); }
    if (ev.recurrenceId) g.overrides.push(ev);
    else if (!g.master) g.master = ev;
    else standalone.push({ master: ev, overrides: [] });
  });

  const internal = [];
  function processGroup(g) {
    if (!g.master || !g.master.dtstart) return;
    if (g.master.status === 'CANCELLED') return;
    const skipKeys = new Set(g.overrides.map(o => overrideKey(o.recurrenceId)).filter(Boolean));
    internal.push(...expandMaster(g.master, { ...ctx, skipKeys }));
    for (const ov of g.overrides) internal.push(...expandOverride(ov, g.master, ctx));
  }
  groups.forEach(processGroup);
  standalone.forEach(processGroup);

  const seen = new Set();
  const publicEvents = [];
  for (const occ of internal) {
    const globalKey = (occ.uid || occ.title) + '|' + occ.key;
    if (seen.has(globalKey)) continue;
    seen.add(globalKey);
    const idBase = (occ.uid || 'evt') + '@' + (occ.allDay ? 'D' + occ.start : occ.start);
    publicEvents.push({
      _sort: sortKey(occ, displayTz),
      _idBase: idBase,
      uid: occ.uid || '',
      title: occ.title,
      start: occ.start,
      end: occ.end,
      allDay: occ.allDay,
      when: formatWhen(occ, displayTz, nowMs),
      location: occ.location || '',
      recurring: !!occ.recurring
    });
  }

  publicEvents.sort((a, b) => a._sort.localeCompare(b._sort) || a.title.localeCompare(b.title));
  const idCount = new Map();
  const out = publicEvents.slice(0, MAX_EVENTS).map(e => {
    let id = e._idBase;
    const n = (idCount.get(id) || 0) + 1;
    idCount.set(id, n);
    if (n > 1) id += '#' + n;
    return {
      id, uid: e.uid, title: e.title, start: e.start, end: e.end,
      allDay: e.allDay, when: e.when, location: e.location, recurring: e.recurring
    };
  });

  return { events: out, timezone: displayTz, windowDays };
}



