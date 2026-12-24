#!/usr/bin/env node
/* Build both web apps into dist/web and deploy them to Firebase Hosting.
     node tools/deploy-web.js               (build + deploy)
     node tools/deploy-web.js --build-only  (staging only, no network)

   Hosted URLs:
     https://family-hub-f1b11.web.app/parent/
     https://family-hub-f1b11.web.app/clara/
   The Android shells load these URLs, so every hosted edit goes live on the
   phones on next app open/resume — no APK install needed.
   dist/web/updates/ + dist/web/updates.json are kept between deploys
   (release-apk.js writes them). Nothing secret goes in dist/web. */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'dist', 'web');
const PROJECT = 'family-hub-f1b11';
const SITE = 'https://' + PROJECT + '.web.app';

function log(msg) { console.log('[deploy-web] ' + msg); }

function run(cmd, args, opts) {
  const res = spawnSync(cmd, args, Object.assign({ stdio: 'inherit', cwd: ROOT }, opts || {}));
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(cmd + ' ' + args.join(' ') + ' exited with ' + res.status);
}

function runShell(command) {
  if (process.platform === 'win32') {
    run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command]);
  } else {
    run('sh', ['-c', command]);
  }
}

function buildWeb() {
  fs.mkdirSync(WEB, { recursive: true });
  const buildWww = path.join(ROOT, 'tools', 'build-www.js');
  for (const [app, folder] of [['parent-app', 'parent'], ['clara-app', 'clara']]) {
    run(process.execPath, [buildWww, app, path.join(WEB, folder)]);
  }
  const version = {
    version: String(Date.now()),
    deployedAt: new Date().toISOString()
  };
  fs.writeFileSync(path.join(WEB, 'version.json'), JSON.stringify(version, null, 2) + '\n');
  fs.writeFileSync(path.join(WEB, 'index.html'),
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Family Hub</title><style>body{font-family:system-ui,sans-serif;background:#e6f2e4;color:#0e3b24;' +
    'padding:40px 20px;max-width:560px;margin:0 auto}a{display:block;background:#fff;border-radius:18px;' +
    'padding:18px;margin:12px 0;text-decoration:none;color:#0e3b24;font-weight:700;box-shadow:0 6px 20px rgba(20,60,35,.1)}' +
    '</style></head><body><h1>Family Hub</h1>' +
    '<a href="./parent/">Family Hub — Parent</a><a href="./clara/">Chore Stars — Clara</a>' +
    '</body></html>\n');
  log('Web built in dist/web (version ' + version.version + ')');
}

function deploy() {
  log('Deploying to Firebase Hosting (' + PROJECT + ')…');
  runShell('npx --yes firebase-tools deploy --only hosting --project ' + PROJECT + ' --non-interactive');
  log('Live: ' + SITE + '/parent/  and  ' + SITE + '/clara/');
}

function main() {
  const buildOnly = process.argv.includes('--build-only');
  buildWeb();
  if (buildOnly) {
    log('Skipping deploy (--build-only).');
    return;
  }
  deploy();
}

try {
  main();
} catch (e) {
  console.error('[deploy-web] FAILED: ' + (e && e.message ? e.message : e));
  process.exit(1);
}
