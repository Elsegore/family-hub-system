/* Run: node tests/core.test.js */
const FH = require('../shared/core.js');
let pass = 0, fail = 0;
function check(name, cond) { if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name); } }

// seed + roles: two parents, both full control
let s = FH.seedState();
check('two parents exist', s.members.filter(m => m.role === 'parent').length === 2);
check('TJ can approve', FH.canApprove(s, 'parent-tj'));
check('wife can approve', FH.canApprove(s, 'parent-mom'));
check('wife can edit theme', FH.canEditTheme(s, 'parent-mom'));
check('wife can control TV', FH.canControlTv(s, 'parent-mom'));
check('Clara cannot approve', !FH.canApprove(s, 'clara'));
check('TV cannot approve/edit', !FH.canApprove(s, 'tv-hub') && !FH.canEditTheme(s, 'tv-hub'));

// approve waiting Clean Litter (max 3) awarding 2 -> stars +2
const before = s.clara.stars;
let r = FH.approveSubmission(s, 'sub-demo-1', 2, 'parent-mom');
check('mom approves, +2 stars', r.ok && s.clara.stars === before + 2);
check('double approve blocked', !FH.approveSubmission(s, 'sub-demo-1', 3, 'parent-tj').ok);
check('kid approve blocked', !FH.approveSubmission(s, 'x', 1, 'clara').ok);

// submit + cap stars at max
r = FH.submitChore(s, 'dishes', 'clara', 'now');
check('Clara submits Dishes', r.ok);
check('duplicate waiting blocked', !FH.submitChore(s, 'dishes', 'clara').ok);
const b2 = s.clara.stars;
r = FH.approveSubmission(s, r.submission.id, 99, 'parent-tj');
check('stars capped at chore max (5)', r.ok && r.starsAwarded === 5 && s.clara.stars === b2 + 5);

// rewards: balance check + parent approval spends
s.clara.stars = 12;
check('cannot request 20-star pizza with 12', !FH.requestReward(s, 'pizza', 'clara').ok);
r = FH.requestReward(s, 'game-night', 'clara');
check('request 10-star game night ok', r.ok);
check('kid cannot approve own reward', !FH.approveRewardRequest(s, r.request.id, 'clara').ok);
r = FH.approveRewardRequest(s, r.request.id, 'parent-mom');
check('mom approves reward, balance 2', r.ok && s.clara.stars === 2);

// parents can edit Clara's star total anytime (logged in history)
check('kid cannot set stars', !FH.setStars(s, 99, 'clara').ok);
check('TV cannot set stars', !FH.setStars(s, 99, 'tv-hub').ok);
check('negative star total rejected', !FH.setStars(s, -1, 'parent-tj').ok && s.clara.stars === 2);
r = FH.setStars(s, 40, 'parent-tj');
check('parent sets stars to 40 with history entry', r.ok && r.balance === 40 && s.clara.stars === 40 &&
  /Stars adjusted \+38 \(now 40 stars\)/.test(s.history[0].text));
r = FH.setStars(s, 0, 'parent-mom');
check('other parent can set stars to 0 with history entry', r.ok && s.clara.stars === 0 &&
  /Stars adjusted -40 \(now 0 stars\)/.test(s.history[0].text));
check('setStars rejects blank / non-numeric', !FH.setStars(s, '', 'parent-tj').ok && !FH.setStars(s, 'abc', 'parent-tj').ok);
check('seed main page has 10x7 layout incl. clock + stars + countdown',
  (() => {
    const lay = FH.seedState().hub.pages[0].layout;
    return Array.isArray(lay) && lay.length === 7 &&
      lay.some(e => e.widget === 'clock') &&
      lay.some(e => e.widget === 'stars') &&
      lay.some(e => e.widget === 'countdown');
  })());

// parent-private value helper (never Clara/TV)
check('value helper 40 stars = 10.00', FH.starValueDollars(40) === '10.00');

// theme: presets + custom background -> CSS vars
let vars = FH.themeCssVars(FH.THEME_PRESETS.ocean);
check('ocean preset vars', vars['--accent'] === '#0077b6' && vars['--app-background'].includes('gradient'));
let custom = JSON.parse(JSON.stringify(FH.THEME_PRESETS.mint));
custom.background = { type: 'image', value: 'https://example.com/family.jpg', overlay: 0.4 };
vars = FH.themeCssVars(custom);
check('custom bg image var', vars['--app-background'].includes('family.jpg') && vars['--bg-overlay'] === '0.4');
let fakeRoot = { style: { props: {}, setProperty(k, v) { this.props[k] = v; } } };
FH.applyTheme(custom, fakeRoot);
check('applyTheme sets vars on root', fakeRoot.style.props['--accent'] === custom.accent);

// prompt 5: season preset suggestion + preset set
check('suggestPresetKey: December -> christmas, October -> halloween, other -> null',
  FH.suggestPresetKey(new Date(2026, 11, 23)) === 'christmas' &&
  FH.suggestPresetKey(new Date(2026, 9, 15)) === 'halloween' &&
  FH.suggestPresetKey(new Date(2026, 5, 1)) === null);
check('THEME_PRESETS include christmas, halloween, birthday',
  ['christmas','halloween','birthday'].every(k => !!FH.THEME_PRESETS[k]));

// seed data matches screenshots
check('seed chores', ['Brush teeth before bed','Dishes','Shower','Clean Litter','Clean your room']
  .every(t => s.chores.some(c => c.title === t)));
check('seed rewards', [25,40,20,10,15].every(n => s.rewards.some(r => r.stars === n)));
check('seed has no old avatar placeholder rewards',
  !s.rewards.some(r => ['santa-hat','puppy-pal','sparkle-trail'].indexOf(r.id) >= 0));
check('seed avatar defaults (pip, empty equipped/owned)',
  s.clara.avatar.monster === 'pip' &&
  s.clara.avatar.equipped.hats === null && s.clara.avatar.owned.length === 0);

// Monster Pack v7: catalog-backed items, request/approve grants item, wear/take off, send back, gift
global.MONSTER_CATALOG = require('../shared/monsters/catalog.json');
let s2 = FH.seedState();
check('getItemList returns 12 hats', FH.getItemList(s2,'hats').length === 12);
check('findCatalogItem finds party-hat', FH.findCatalogItem(s2,'party-hat') && FH.findCatalogItem(s2,'party-hat').title === 'Party Hat');
check('findCatalogItem missing -> null', FH.findCatalogItem(s2,'nope') === null);
var rItem = FH.requestReward(s2,'party-hat','clara');
check('request item ok', rItem.ok && rItem.request.itemId === 'party-hat' && rItem.request.stars === 8);
check('approve item grants ownership', (function(){ var a=FH.approveRewardRequest(s2,rItem.request.id,'parent-tj'); return a.ok && s2.clara.avatar.owned.indexOf('party-hat') >= 0; })());
check('wear owned item ok', FH.wearItem(s2,'hats','party-hat').ok);
check('wear unowned item blocked', !FH.wearItem(s2,'hats','crown').ok);
check('takeOff works', FH.takeOffItem(s2,'hats').ok && s2.clara.avatar.equipped.hats === null);
let r2 = FH.requestReward(s2,'crown','clara');
check('request crown ok', r2.ok);
check('send back reward request', FH.sendBackRewardRequest(s2,r2.request.id,'parent-tj').ok && r2.request.status === 'sent-back');
let g = FH.giftItem(s2,'puppy','parent-mom');
check('gift item grants ownership', g.ok && s2.clara.avatar.owned.indexOf('puppy') >= 0);
check('already-owned item cannot be requested again', !FH.requestReward(s2,'party-hat','clara').ok);
check('double approve item blocked', !FH.approveRewardRequest(s2,rItem.request.id,'parent-mom').ok);

// Monster Pack shop overrides (stars only, parent-edited)
var s3 = FH.seedState();
check('setShopPrice override', FH.setShopPrice(s3,'party-hat',12).ok && FH.findCatalogItem(s3,'party-hat').stars === 12);
check('shop override reflected in list', FH.getItemList(s3,'hats').find(function(x){return x.id==='party-hat';}).stars === 12);
check('setShopPrice rejects 0', !FH.setShopPrice(s3,'party-hat',0).ok);
check('setShopPrice back to catalog clears override',
  FH.setShopPrice(s3,'party-hat',8).ok && !('party-hat' in s3.shop.priceOverrides));
check('hidden item removed from Clara list',
  FH.setShopHidden(s3,'party-hat',true).ok && !FH.getItemList(s3,'hats').some(function(x){return x.id==='party-hat';}));
check('unhide restores item',
  FH.setShopHidden(s3,'party-hat',false).ok && FH.getItemList(s3,'hats').some(function(x){return x.id==='party-hat';}));
check('catalog has 4 monsters, 60 items, prices in stars only',
  global.MONSTER_CATALOG.monsters.length === 4 && global.MONSTER_CATALOG.items.length === 60 &&
  global.MONSTER_CATALOG.items.every(function(i){ return typeof i.price_stars === 'number' && !('price_usd' in i) && !('priceDollars' in i); }));
check('seed shop defaults empty', s3.shop.hidden.length === 0 && Object.keys(s3.shop.priceOverrides).length === 0);

// Push notification settings (shared theme-style doc, stars only)
var nd = FH.defaultNotificationSettings();
check('notification defaults: all instant, quiet 20:30-07:00, digest 18:00, 30 min reminder',
  nd.enabled === true && nd.events.choreSubmitted === 'instant' && nd.events.choreReminder === 'instant' &&
  nd.quietHours.enabled === true && nd.quietHours.start === '20:30' && nd.quietHours.end === '07:00' &&
  nd.digestTime === '18:00' && nd.reminders.minutesBefore === 30 && nd.timezone === '');
check('notification events cover 6 family events', FH.NOTIFY_EVENTS.length === 6 &&
  FH.NOTIFY_EVENTS.every(function(ev){ return ev.key in nd.events && ev.audience && ev.label; }));
var nn = FH.normalizeNotificationSettings({
  enabled: false,
  events: { choreSubmitted: 'digest', rewardRequested: 'off', choreApproved: 'bogus' },
  quietHours: { enabled: false, start: '99:99', end: '06:15' },
  digestTime: 'bad', reminders: { minutesBefore: 500 }, timezone: 'America/Chicago'
});
check('normalize notifications keeps valid + clamps invalid',
  nn.enabled === false && nn.events.choreSubmitted === 'digest' && nn.events.rewardRequested === 'off' &&
  nn.events.choreApproved === 'instant' && nn.quietHours.enabled === false &&
  nn.quietHours.start === '20:30' && nn.quietHours.end === '06:15' &&
  nn.digestTime === '18:00' && nn.reminders.minutesBefore === 30 && nn.timezone === 'America/Chicago');
check('normalize rejects bogus timezone string', FH.normalizeNotificationSettings({ timezone: 'bad tz!' }).timezone === '');
check('seed includes notifications defaults', s3.notifications && s3.notifications.events.choreSubmitted === 'instant' &&
  !/\$|dollar/i.test(JSON.stringify(s3.notifications)));
check('loadState migrates missing notifications settings', (function(){
  var old = global.localStorage;
  var store = {};
  global.localStorage = { getItem:function(k){ return store[k] || null; }, setItem:function(k,v){ store[k]=String(v); } };
  store.familyhub_state_v1 = JSON.stringify({ chores:[], rewards:[], submissions:[], rewardRequests:[], history:[], members:[], clara:{ stars:1, streakDays:0 } });
  var loaded = FH.loadState();
  global.localStorage = old;
  return loaded.notifications && loaded.notifications.enabled === true &&
    loaded.notifications.events.choreSubmitted === 'instant' && loaded.clara.avatar && loaded.shop;
})());

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
