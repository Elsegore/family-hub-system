#!/usr/bin/env node
/* Publish a native shell APK release.
     node tools/release-apk.js [parent-app|clara-app ...] [--notes "..."]
                               [--name 1.2.0] [--code 5] [--no-deploy]

   - Bumps versionCode (and optionally versionName) in the app's
     android/app/build.gradle (default: current + 1).
   - Builds debug APK(s) with tools/build-apks.js (same signing key as the
     shells already installed, so they install over the old app).
   - Stages APKs in dist/updates/ and uploads them to a public GitHub
     release (Elsegore/family-hub-system). Firebase Hosting on the Spark
     plan rejects executable files, so GitHub Releases is the public
     download host for the in-app one-tap updater.
   - Writes SHA-256 + notes to dist/web/updates.json with the GitHub
     release download URL, then runs tools/deploy-web.js.
   Usage without app names releases both apps. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'dist', 'web');
const UPDATES_DIR = path.join(ROOT, 'dist', 'updates');
const UPDATES_JSON = path.join(WEB, 'updates.json');
const REPO = 'Elsegore/family-hub-system';
const RELEASE_BASE = 'https://github.com/' + REPO + '/releases/download';
const APPS = {
  'parent-app': { key: 'parent', apk: 'FamilyHubParent-debug.apk', hosted: 'FamilyHubParent.apk', gradle: 'parent-app/android/app/build.gradle' },
  'clara-app': { key: 'clara', apk: 'ChoreStars-debug.apk', hosted: 'ChoreStars.apk', gradle: 'clara-app/android/app/build.gradle' }
};

function log(msg) { console.log('[release-apk] ' + msg); }

function parseArgs(argv) {
  const opts = { apps: [], code: null, name: null, notes: '', deploy: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--notes') opts.notes = argv[++i] || '';
    else if (a === '--name') opts.name = argv[++i] || null;
    else if (a === '--code') opts.code = Number(argv[++i]) || null;
    else if (a === '--no-deploy') opts.deploy = false;
    else if (APPS[a]) opts.apps.push(a);
    else if (a === '--help' || a === '-h') {
      console.log('usage: node tools/release-apk.js [parent-app|clara-app ...] [--notes "..."] [--name 1.2.0] [--code 5] [--no-deploy]');
      process.exit(0);
    } else {
      throw new Error('Unknown option: ' + a);
    }
  }
  if (!opts.apps.length) opts.apps = Object.keys(APPS);
  return opts;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return {}; }
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function bumpGradle(rel, nextCode, nextName) {
  const file = path.join(ROOT, rel);
  let text = fs.readFileSync(file, 'utf8');
  let curCode = 0, curName = '';
  text = text.replace(/versionCode\s+(\d+)/, function (m, n) { curCode = Number(n); return 'versionCode ' + nextCode; });
  if (nextName) {
    text = text.replace(/versionName\s+"([^"]*)"/, function (m, n) { curName = n; return 'versionName "' + nextName + '"'; });
  } else {
    const m = /versionName\s+"([^"]*)"/.exec(text);
    curName = m ? m[1] : '';
  }
  fs.writeFileSync(file, text);
  return { oldCode: curCode, versionName: nextName || curName };
}

function run(cmd, args) {
  const res = spawnSync(cmd, args, { stdio: 'inherit', cwd: ROOT });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(cmd + ' ' + args.join(' ') + ' exited with ' + res.status);
}

function runGh(args) {
  const res = spawnSync('gh', args, { stdio: 'inherit', cwd: ROOT });
  if (res.error) throw res.error;
  return res.status === 0;
}

function relPosix(p) {
  return p.split(path.sep).join('/');
}

/* Create the GitHub release if missing, then (re)upload the APK files. */
function ensureRelease(tag, files) {
  if (!runGh(['release', 'view', tag, '--repo', REPO])) {
    const args = ['release', 'create', tag, '--repo', REPO, '--title', tag, '--notes', 'Family Hub shell APKs (' + tag + ')'];
    args.push('--');
    for (const f of files) args.push(relPosix(path.relative(ROOT, f)));
    if (!runGh(args)) throw new Error('gh release create failed for ' + tag);
  }
  const args = ['release', 'upload', tag, '--repo', REPO, '--clobber'];
  for (const f of files) args.push(relPosix(path.relative(ROOT, f)));
  if (!runGh(args)) throw new Error('gh release upload failed for ' + tag);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(UPDATES_DIR, { recursive: true });
  const updates = readJson(UPDATES_JSON);
  updates.apps = updates.apps || {};
  const plan = [];

  for (const app of opts.apps) {
    const meta = APPS[app];
    const existing = updates.apps[meta.key] || {};
    const gradleFile = path.join(ROOT, meta.gradle);
    const gradleText = fs.readFileSync(gradleFile, 'utf8');
    const curCodeMatch = /versionCode\s+(\d+)/.exec(gradleText);
    const curCode = curCodeMatch ? Number(curCodeMatch[1]) : 0;
    const nextCode = opts.code != null ? opts.code : Math.max(curCode, Number(existing.versionCode) || 0) + 1;
    if (existing.versionCode && nextCode <= Number(existing.versionCode)) {
      throw new Error('versionCode ' + nextCode + ' for ' + meta.key + ' must be greater than published ' + existing.versionCode);
    }
    const bumped = bumpGradle(meta.gradle, nextCode, opts.name);
    log(meta.key + ': versionCode ' + bumped.oldCode + ' -> ' + nextCode + ' (' + bumped.versionName + ')');
    plan.push({ app: app, meta: meta, nextCode: nextCode, versionName: bumped.versionName });
  }

  log('Building APK(s): ' + opts.apps.join(', ') + ' (takes a couple of minutes)…');
  run(process.execPath, [path.join(ROOT, 'tools', 'build-apks.js')].concat(opts.apps));

  const entries = [];
  for (const item of plan) {
    const src = path.join(ROOT, 'dist', item.meta.apk);
    if (!fs.existsSync(src)) throw new Error('APK not found: ' + src);
    const dest = path.join(UPDATES_DIR, item.meta.hosted);
    fs.copyFileSync(src, dest);
    const entry = {
      versionCode: item.nextCode,
      versionName: item.versionName,
      apk: RELEASE_BASE + '/v' + item.versionName + '/' + item.meta.hosted,
      sha256: sha256File(dest),
      notes: opts.notes || '',
      releasedAt: new Date().toISOString()
    };
    updates.apps[item.meta.key] = entry;
    log(item.meta.key + ' APK staged in dist/updates and will be uploaded to ' + entry.apk);
    entries.push({ tag: 'v' + item.versionName, files: [dest], entry: entry });
  }
  updates.updatedAt = new Date().toISOString();
  fs.writeFileSync(UPDATES_JSON, JSON.stringify(updates, null, 2) + '\n');

  // Upload to the public GitHub release (one release per versionName).
  const byTag = {};
  for (const e of entries) (byTag[e.tag] = byTag[e.tag] || []).push(e);
  for (const tag of Object.keys(byTag)) {
    const files = byTag[tag].map(function (e) { return e.files[0]; });
    log('Publishing ' + files.map(function (f) { return path.basename(f); }).join(', ') + ' to release ' + tag + '…');
    ensureRelease(tag, files);
  }

  if (opts.deploy) {
    const dep = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'deploy-web.js')], { cwd: ROOT, stdio: 'inherit' });
    if (dep.error) throw dep.error;
    if (dep.status !== 0) throw new Error('deploy-web.js exited with ' + dep.status);
  } else {
    log('Skipping deploy (--no-deploy).');
  }
  log('Done.');
}

try {
  main();
} catch (e) {
  console.error('[release-apk] FAILED: ' + (e && e.message ? e.message : e));
  process.exit(1);
}
