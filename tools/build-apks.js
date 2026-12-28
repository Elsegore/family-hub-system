#!/usr/bin/env node
/* Build debug APKs for parent-app and/or clara-app with Capacitor.
   Assembles the app in a local temp workspace (avoids Google Drive / synced
   folder file-lock errors during npm install and Gradle), then copies the APK
   into dist/.

   Usage:
     node tools/build-apks.js                 (both apps)
     node tools/build-apks.js parent-app      (one app)
     node tools/build-apks.js clara-app

   Needs: Node 18+, JDK 17 or 21, Android SDK with platform 34 + build-tools
   34.0.0. The script looks for the SDK in ANDROID_HOME / ANDROID_SDK_ROOT or
   the standard Android Studio location (%LOCALAPPDATA%\Android\Sdk on Windows).
   The app embeds shared/firebase-config.js at build time, so edit that file
   (DEMO_MODE:false + Firebase config) before running this to make live APKs.
*/
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const BUILD_ROOT = path.join(os.tmpdir(), 'family-hub-build');
const DIST = path.join(ROOT, 'dist');
const APPS = {
  'parent-app': { apk: 'FamilyHubParent-debug.apk' },
  'clara-app': { apk: 'ChoreStars-debug.apk' }
};

function log(msg) { console.log('[build-apks] ' + msg); }

function run(cmd, args, opts) {
  opts = opts || {};
  const res = spawnSync(cmd, args, Object.assign({ stdio: 'inherit' }, opts));
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(cmd + ' ' + args.join(' ') + ' exited with ' + res.status);
}

function runShell(command, opts) {
  opts = opts || {};
  if (process.platform === 'win32') {
    run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command], opts);
  } else {
    run('sh', ['-c', command], opts);
  }
}

function runCap(appDir, args) {
  const capBin = path.join(appDir, 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor');
  run(process.execPath, [capBin].concat(args), { cwd: appDir });
}

function copyAndroid(src, dest) {
  const srcNorm = src.replace(/\\/g, '/');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(src, dest, {
    recursive: true,
    filter: function (p) {
      const rel = p.replace(/\\/g, '/').slice(srcNorm.length + 1);
      if (!rel) return true;
      if (rel === 'local.properties') return false;
      const parts = rel.split('/');
      return !(parts.includes('build') || parts.includes('.gradle') || parts.includes('.idea'));
    }
  });
}

function prepareApp(app) {
  const srcApp = path.join(ROOT, app);
  const dstApp = path.join(BUILD_ROOT, app);
  fs.mkdirSync(BUILD_ROOT, { recursive: true });
  fs.mkdirSync(dstApp, { recursive: true });

  // shared/ + tools/build-www.js
  const sharedSrc = path.join(ROOT, 'shared');
  const sharedDst = path.join(BUILD_ROOT, 'shared');
  fs.rmSync(sharedDst, { recursive: true, force: true });
  fs.cpSync(sharedSrc, sharedDst, { recursive: true });
  const toolsDst = path.join(BUILD_ROOT, 'tools');
  fs.mkdirSync(toolsDst, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'tools', 'build-www.js'), path.join(toolsDst, 'build-www.js'));

  // App web files + package files
  ['index.html', 'app.js', 'package.json', 'package-lock.json', 'capacitor.config.json'].forEach(function (f) {
    const p = path.join(srcApp, f);
    if (fs.existsSync(p)) fs.copyFileSync(p, path.join(dstApp, f));
  });

  // Android project (keep generated build dirs out of the copy)
  const srcAndroid = path.join(srcApp, 'android');
  if (fs.existsSync(srcAndroid)) {
    copyAndroid(srcAndroid, path.join(dstApp, 'android'));
  } else {
    log('No ' + app + '/android folder yet — will run npx cap add android.');
  }
}

function ensureDeps(appDir) {
  const need = [
    path.join(appDir, 'node_modules', '@capacitor', 'cli', 'package.json'),
    path.join(appDir, 'node_modules', '@capacitor', 'android', 'package.json'),
    path.join(appDir, 'node_modules', '@capacitor', 'splash-screen', 'package.json'),
    path.join(appDir, 'node_modules', '@capacitor', 'push-notifications', 'package.json')
  ];
  if (need.every(function (p) { return fs.existsSync(p); })) return;
  log('Installing Capacitor packages (first run only)…');
  runShell('npm install --no-audit --no-fund', { cwd: appDir });
}

function findAndroidSdk() {
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(local, 'Android', 'Sdk'),
    path.join(os.homedir(), 'Android', 'Sdk'),
    path.join(os.homedir(), 'Library', 'Android', 'sdk'),
    'C:\\Android\\Sdk'
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'platforms', 'android-34')) && fs.existsSync(path.join(c, 'build-tools', '34.0.0'))) return c;
  }
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'platforms'))) return c;
  }
  return null;
}

function findJavaHome() {
  if (process.env.JAVA_HOME && fs.existsSync(process.env.JAVA_HOME)) return process.env.JAVA_HOME;
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const bases = [
    path.join(pf, 'Eclipse Adoptium'),
    path.join(pf, 'Java'),
    path.join(pf, 'Microsoft'),
    '/usr/lib/jvm',
    '/Library/Java/JavaVirtualMachines'
  ];
  for (const base of bases) {
    if (!fs.existsSync(base)) continue;
    const dirs = fs.readdirSync(base).sort().reverse();
    for (const d of dirs) {
      const p = path.join(base, d);
      if (fs.existsSync(path.join(p, 'bin', 'java.exe')) || fs.existsSync(path.join(p, 'bin', 'java'))) return p;
    }
  }
  return null;
}

function buildApp(app) {
  log('=== ' + app + ' ===');
  prepareApp(app);
  const appDir = path.join(BUILD_ROOT, app);
  ensureDeps(appDir);

  const buildWww = path.join(BUILD_ROOT, 'tools', 'build-www.js');
  run(process.execPath, [buildWww, app], { cwd: BUILD_ROOT, shell: false });

  let androidDir = path.join(appDir, 'android');
  if (!fs.existsSync(androidDir)) {
    runCap(appDir, ['add', 'android']);
    androidDir = path.join(appDir, 'android');
  }
  runCap(appDir, ['sync', 'android']);

  // Keep the repo copy's web assets in step with what was just built (for Android Studio).
  const srcAssets = path.join(androidDir, 'app', 'src', 'main', 'assets');
  const dstAssets = path.join(ROOT, app, 'android', 'app', 'src', 'main', 'assets');
  if (fs.existsSync(dstAssets)) {
    try {
      fs.cpSync(srcAssets, dstAssets, { recursive: true });
    } catch (e) {
      log('Note: could not refresh ' + app + '/android assets (' + e.message + ')');
    }
  }

  const sdk = findAndroidSdk();
  if (!sdk) {
    throw new Error('Android SDK not found. Install Android Studio or the Android command-line tools with platform 34 + build-tools 34.0.0, then set ANDROID_HOME.');
  }
  fs.writeFileSync(path.join(androidDir, 'local.properties'), 'sdk.dir=' + sdk.replace(/\\/g, '/') + '\n');

  const env = Object.assign({}, process.env, { ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk });
  const javaHome = findJavaHome();
  if (javaHome) env.JAVA_HOME = javaHome;

  if (process.platform === 'win32') {
    runShell('gradlew.bat assembleDebug --no-daemon --console=plain', { cwd: androidDir, env: env });
  } else {
    run('./gradlew', ['assembleDebug', '--no-daemon', '--console=plain'], { cwd: androidDir, env: env });
  }

  const apkSrc = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
  if (!fs.existsSync(apkSrc)) throw new Error('APK not found at ' + apkSrc);
  fs.mkdirSync(DIST, { recursive: true });
  const apkDest = path.join(DIST, APPS[app].apk);
  fs.copyFileSync(apkSrc, apkDest);
  log('APK ready: ' + apkDest + ' (' + (fs.statSync(apkDest).size / 1048576).toFixed(1) + ' MB)');
}

function main() {
  const args = process.argv.slice(2).filter(function (a) { return !a.startsWith('-'); });
  const apps = args.length ? args : Object.keys(APPS);
  for (const a of apps) {
    if (!APPS[a]) {
      console.error('usage: node tools/build-apks.js [parent-app|clara-app]');
      process.exit(1);
    }
  }
  log('Workspace: ' + BUILD_ROOT);
  for (const a of apps) buildApp(a);
  log('Done. APKs are in ' + DIST);
}

try {
  main();
} catch (e) {
  console.error('[build-apks] FAILED: ' + (e && e.message ? e.message : e));
  process.exit(1);
}
