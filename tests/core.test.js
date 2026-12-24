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
check('seed main page has 10x7 layout incl. clock + stars',
  FH.seedState().hub.pages[0].layout.length === 6 &&
  FH.seedState().hub.pages[0].layout.some(e => e.widget === 'clock') &&
  FH.seedState().hub.pages[0].layout.some(e => e.widget === 'stars'));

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

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
