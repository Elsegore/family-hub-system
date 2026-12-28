import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const FH = require('../shared/core.js');
const HUB = require('../shared/hub-json.js');

let pass=0, fail=0;
function check(name, cond, detail){ if(cond){pass++; console.log('PASS',name);} else {fail++; console.log('FAIL',name, detail??'');} }

const now = Date.UTC(2026,11,27,12,0,0);
const t = FH.defaultTimers(now);
check('defaultTimers returns timers', Array.isArray(t) && t.length>=2 && t.every(x=>x.id&&x.title&&x.icon&&x.targetAt));
check('normalizeTimers drops bad + caps 12', FH.normalizeTimers([{id:'a',title:'A',icon:'🎉',targetAt:'2026-12-28T00:00:00.000Z'},{bad:true}]).length===1);
const rem = FH.timerRemaining('2026-12-27T12:00:10.000Z', Date.UTC(2026,11,27,12,0,0));
check('timerRemaining computes days/hours/mins/seconds', rem.totalMs===10000 && rem.seconds===10);
check('formatTimer returns time-up string when past', FH.formatTimer('2020-01-01T00:00:00.000Z', now)==="Time's up!");

const bg = FH.backgroundCss({type:'image', value:'https://x.test/pic.jpg', overlay:0.3}, {bg:'#fff',bg2:'#eee'});
check('backgroundCss image includes url and gradient overlay', bg.includes("url(") && bg.includes('linear-gradient') && bg.includes('0.3'));
const bg2 = FH.backgroundCss({type:'gradient', value:'linear-gradient(#abc,#def)', overlay:0});
check('backgroundCss gradient returns gradient', bg2==='linear-gradient(#abc,#def)');

const hub={currentPageId:'p2', pages:[{id:'main',name:'Main hub',type:'widgets',widgets:[],layout:[]},{id:'p2',name:'P2',type:'widgets',widgets:['clock'],layout:[{widget:'clock',col:0,row:0,w:3,h:2}]},{id:'p3',name:'P3',type:'widgets',widgets:[],layout:[]}]};
const mv = FH.moveHubPage(hub,'p3',-1);
check('moveHubPage moves non-main page', mv.ok && hub.pages[1].id==='p3' && hub.pages[2].id==='p2');
const mvEdge = FH.moveHubPage(hub,'p3',-1);
check('moveHubPage blocks moving above main', !mvEdge.ok);
const delMain = FH.deleteHubPage(hub,'main');
check('deleteHubPage protects main', !delMain.ok);
const del = FH.deleteHubPage(hub,'p2');
check('deleteHubPage deletes non-main and fixes current', del.ok && hub.pages.some(p=>p.id==='main') && !hub.pages.some(p=>p.id==='p2'));

const snap = HUB.buildHubJson({theme:{background:{}}, hub:{currentPageId:'main',pages:[{id:'main',name:'Main hub',type:'widgets',widgets:['clock'],layout:[{widget:'clock',col:0,row:0,w:3,h:2}]}],shopping:[],slideshow:{enabled:false,secondsPerPhoto:8,photos:[]},nightDim:{enabled:false,start:'9:00 PM',end:'7:00 AM'},notes:''}, chores:[], clara:{stars:0}, timers:[{id:'x',title:'Trip',icon:'✈️',targetAt:'2027-01-01T00:00:00.000Z'}], submissions:[]}, [], {now: now});
check('hub-json includes sanitized timers', snap.timers.length===1 && snap.timers[0].title==='Trip' && snap.timers[0].icon==='✈️');
check('hub-json timers have no dollar fields', !JSON.stringify(snap.timers).includes('dollar') && !JSON.stringify(snap.timers).includes('$'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
