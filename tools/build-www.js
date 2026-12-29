/* Assemble a self-contained www folder for Capacitor / Firebase Hosting:
     node tools/build-www.js parent-app [outDir]   (or clara-app)
   Copies the app + shared/ inside it and rewrites ../shared -> ./shared.
   Default outDir is <app>/www; deploy-web.js passes dist/web/<app>. */
const fs = require('fs');
const path = require('path');

const app = process.argv[2];
if (app !== 'parent-app' && app !== 'clara-app') {
  console.error('usage: node tools/build-www.js parent-app|clara-app');
  process.exit(1);
}
const root = path.resolve(__dirname, '..');
const src = path.join(root, app);
const out = process.argv[3] ? path.resolve(process.argv[3]) : path.join(src, 'www');
const shared = path.join(out, 'shared');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(shared, { recursive: true });

fs.copyFileSync(path.join(src, 'index.html'), path.join(out, 'index.html'));
fs.copyFileSync(path.join(src, 'app.js'), path.join(out, 'app.js'));

const sharedFiles = ['core.js', 'theme.css', 'firebase.js', 'firebase-config.js', 'calendar.js', 'grid.js', 'hub-json.js', 'updater.js', 'permissions.js', 'notify.js'];
for (const f of sharedFiles) {
  const p = path.join(root, 'shared', f);
  if (fs.existsSync(p)) fs.copyFileSync(p, path.join(shared, f));
}

// Copy shared/monsters/ (catalog.json, monster-avatar.js, monster-animations.css, monsters/, items/)
function copyDirRecursive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, entry.name);
    const d = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}
const monstersSrc = path.join(root, 'shared', 'monsters');
if (fs.existsSync(monstersSrc)) copyDirRecursive(monstersSrc, path.join(shared, 'monsters'));

const htmlPath = path.join(out, 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8').replace(/\.\.\/shared\//g, './shared/');
fs.writeFileSync(htmlPath, html);

console.log('Built ' + out + ' — webDir is www, now run: npx cap sync android');
