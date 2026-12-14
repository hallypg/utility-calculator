/* Copy the web app into www/, the folder the iPhone app is built from.
   The repository root also holds tests, tools, node_modules and ios/, none of
   which belong inside the app. Nothing is transformed: the iPhone app runs
   exactly the files the web app serves. The service worker is left out; the
   App Store does its job there (see js/native.js). */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'www');
const ship = ['index.html', 'styles.css', 'manifest.webmanifest', 'version.json', 'js', 'icons'];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
for (const item of ship) {
  fs.cpSync(path.join(root, item), path.join(out, item), { recursive: true });
}
console.log(`www/ ready: ${ship.join(', ')}`);
