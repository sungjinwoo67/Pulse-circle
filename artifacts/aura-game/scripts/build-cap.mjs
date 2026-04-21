/**
 * Capacitor build script.
 * Assembles cap-dist/ from the static game files in public/ and index.html,
 * then runs `cap sync android` to push assets into the Android project.
 *
 * Usage:  node scripts/build-cap.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const root  = path.resolve(__dir, '..');
const src   = path.join(root, 'public');
const dist  = path.join(root, 'cap-dist');

// Clean and recreate cap-dist
if (fs.existsSync(dist)) fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

// Copy public/ → cap-dist/
function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const srcPath = path.join(from, entry.name);
    const dstPath = path.join(to, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, dstPath);
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}
copyDir(src, dist);

// Copy index.html → cap-dist/index.html
fs.copyFileSync(path.join(root, 'index.html'), path.join(dist, 'index.html'));

console.log('✓ cap-dist/ assembled');

// Sync to Android
execSync('npx cap sync android', { cwd: root, stdio: 'inherit' });
