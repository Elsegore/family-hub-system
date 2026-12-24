#!/usr/bin/env node
/* Optional: watch web sources and auto-deploy to Firebase Hosting on save.
     node tools/watch-web.js
   Watches parent-app/, clara-app/, shared/ (.html/.js/.css) and runs
   tools/deploy-web.js after a 2.5 s quiet period. Edits made through opencode
   are deployed by the agent after tests; this watcher is for manual VS Code
   edits. Ctrl+C to stop. */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const WATCH = ['parent-app', 'clara-app', 'shared'].map(function (d) { return path.join(ROOT, d); });
const IGNORE = /(?:^|[\\/])(www|android|node_modules|\.git)(?:[\\/]|$)/;
const EXTS = /\.(html|js|css)$/i;

let timer = null;
let running = false;
let pending = false;

function log(msg) { console.log('[watch-web] ' + msg); }

function deploy() {
  if (running) { pending = true; return; }
  running = true;
  pending = false;
  log('Deploying…');
  const child = spawn(process.execPath, [path.join(__dirname, 'deploy-web.js')], { cwd: ROOT, stdio: 'inherit' });
  child.on('exit', function (code) {
    running = false;
    if (code === 0) log('Deployed.');
    else log('Deploy failed (exit ' + code + '). Fix the error and save again.');
    if (pending) deploy();
  });
  child.on('error', function (err) {
    running = false;
    log('Could not start deploy: ' + err.message);
  });
}

function changed(file) {
  if (!file) return;
  const rel = String(file);
  if (IGNORE.test(rel) || !EXTS.test(rel)) return;
  clearTimeout(timer);
  timer = setTimeout(deploy, 2500);
}

for (const dir of WATCH) {
  if (!fs.existsSync(dir)) continue;
  try {
    fs.watch(dir, { recursive: true }, function (event, file) { changed(file); });
    log('Watching ' + path.relative(ROOT, dir));
  } catch (e) {
    log('Could not watch ' + dir + ': ' + e.message);
  }
}
log('Save a file in parent-app/, clara-app/ or shared/ to auto-deploy. Ctrl+C stops.');

process.on('SIGINT', function () { process.exit(0); });
