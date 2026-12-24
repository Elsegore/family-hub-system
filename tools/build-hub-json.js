#!/usr/bin/env node
/* Build dist/hub.json for the TV hub (Roku) with the live calendar from
   CALENDAR_WORKER_URL in shared/firebase-config.js.
     node tools/build-hub-json.js [outFile] [--demo]
   Without --demo the worker URL must be configured and reachable; the script
   exits non-zero instead of writing a stale/demo calendar. The calendar is
   read-only from the worker; the secret iCal link never appears here.
   No dollar values are included (TV must never show them). */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const FH = require(path.join(root, 'shared', 'core.js'));
const CAL = require(path.join(root, 'shared', 'calendar.js'));
const HUB = require(path.join(root, 'shared', 'hub-json.js'));

function loadConfig() {
  /* FAMILY_HUB_CONFIG_PATH lets tests point at a throwaway config. */
  const file = process.env.FAMILY_HUB_CONFIG_PATH || path.join(root, 'shared', 'firebase-config.js');
  if (!fs.existsSync(file)) return {};
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  return (sandbox.window && sandbox.window.FAMILY_HUB_CONFIG) || {};
}

function demoEvents(state) {
  return (state.calendarDemo || []).map(function (e, i) {
    return {
      id: 'demo-' + i, uid: 'demo-' + i, title: e.title, start: '', end: '',
      allDay: !!e.allDay, when: e.when, location: '', recurring: false
    };
  });
}

async function main() {
  const args = process.argv.slice(2);
  const demo = args.includes('--demo');
  const outArg = args.find(function (a) { return !a.startsWith('--'); });
  const outFile = path.resolve(root, outArg || path.join('dist', 'hub.json'));
  const config = loadConfig();
  const state = FH.seedState();
  let events, source, fetchedAt = '';

  if (CAL.isConfigured(config)) {
    const res = await CAL.fetchCalendar({ config: config });
    events = res.events;
    fetchedAt = res.fetchedAt;
    source = 'worker';
    console.log('[hub-json] Calendar: ' + events.length + ' events from ' + CAL.workerUrl(config));
  } else if (demo) {
    events = demoEvents(state);
    source = 'demo';
    console.warn('[hub-json] --demo: using sample calendar events (not the live calendar).');
  } else {
    throw new Error('CALENDAR_WORKER_URL is not set in shared/firebase-config.js. Deploy calendar-worker/, paste the worker URL, and run this again (or pass --demo for a sample hub.json).');
  }

  const hub = HUB.buildHubJson(state, events, { calendarSource: source, calendarFetchedAt: fetchedAt });
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(hub, null, 2) + '\n');
  console.log('[hub-json] Wrote ' + outFile + ' (' + hub.calendar.length + ' calendar lines, ' + hub.chores.length + ' chores, ' + hub.claraStars + ' stars)');
}

main().catch(function (e) {
  console.error('[hub-json] Failed: ' + ((e && e.message) || e));
  process.exit(1);
});
