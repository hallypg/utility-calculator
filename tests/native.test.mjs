/* The iPhone app runs the web app inside Capacitor, which injects
   window.Capacitor and its plugins before any page script. This suite stands
   in for that shell: the same objects, recording what the app asks of them.
   It checks the paths that only run inside the app — native storage, files
   through the share sheet, no service worker — while the other suites cover
   the browser. Nothing here proves the Xcode build; that needs a Mac. */
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = 'http://127.0.0.1:8765';
const SHOT = process.env.OUT_DIR || '.';
fs.mkdirSync(SHOT, { recursive: true });
const errors = [];
const step = async (n, f) => { try { await f(); console.log('  ok  ' + n); } catch (e) { console.log('  FAIL ' + n + ' :: ' + e.message); errors.push(n); } };

/* The stand-in shell. Preferences live in sessionStorage so they outlast a
   reload and stay separate from localStorage, which is what iOS can clear. */
const shell = () => {
  const box = () => JSON.parse(sessionStorage.getItem('__prefs') || '{}');
  const keep = v => sessionStorage.setItem('__prefs', JSON.stringify(v));
  const log = (kind, v) => {
    const all = JSON.parse(sessionStorage.getItem('__log') || '[]');
    all.push({ kind, ...v });
    sessionStorage.setItem('__log', JSON.stringify(all));
  };
  window.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => 'ios',
    Plugins: {
      Preferences: {
        get: async ({ key }) => ({ value: key in box() ? box()[key] : null }),
        set: async ({ key, value }) => { const b = box(); b[key] = value; keep(b); },
        remove: async ({ key }) => { const b = box(); delete b[key]; keep(b); }
      },
      Filesystem: {
        writeFile: async ({ path, data, directory, encoding }) => {
          log('file', { path, directory, encoding: encoding || null, data });
          return { uri: `file:///var/mobile/Caches/${path}` };
        }
      },
      Photos: {
        saveImage: async ({ name, data }) => {
          if (sessionStorage.getItem('__denyPhotos')) throw Object.assign(new Error('Photos access is off'), { code: 'DENIED' });
          log('photo', { name, data });
        }
      },
      Share: {
        share: async opts => {
          log('share', { files: opts.files });
          if (sessionStorage.getItem('__cancelShare')) {
            sessionStorage.removeItem('__cancelShare');
            throw new Error('Share canceled');
          }
          return { activityType: 'com.apple.DocumentManagerUICore.SaveToFiles' };
        }
      }
    }
  };
};

const seed = {
  version: 1,
  settings: { lang: 'en', currency: 'RM', currencyAfter: false, elecRate: 0.52, waterRate: 1.35,
    elecUnit: 'kWh', waterUnit: 'm³', dueDays: 14, decimals: 2, invoiceNote: '' },
  units: [{ id: 'u1', label: 'A1', tenantName: 'Sarah', phone: '123', rent: 1200, archived: false }],
  bills: [{ id: 'b1', unitId: 'u1', month: '2026-10', issuedOn: '2026-11-01',
    elecPrev: 4200, elecCurr: 4512, waterPrev: 880, waterCurr: 914,
    elecRate: 0.52, waterRate: 1.35, rent: 1200, adjustment: 0, adjustmentNote: '' }],
  lastBackupAt: null
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await ctx.addInitScript(shell);
const page = await ctx.newPage();
page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
page.on('dialog', d => d.accept());

const prefs = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('__prefs') || '{}'));
const log = kind => page.evaluate(k => JSON.parse(sessionStorage.getItem('__log') || '[]').filter(x => x.kind === k), kind);
const clearLog = () => page.evaluate(() => sessionStorage.removeItem('__log'));
const units = () => page.evaluate(async () => (await import('./js/store.js')).State.data.units.map(u => u.label));

await page.goto(BASE + '/index.html#/home', { waitUntil: 'networkidle' });

await step('the app knows it is inside the shell', async () => {
  const native = await page.evaluate(async () => (await import('./js/native.js')).isNative);
  if (!native) throw new Error('isNative is false under the stand-in shell');
});

await step('the first save lands in native storage as well as the mirror', async () => {
  // First run saves the detected language straight away.
  const p = await prefs();
  const mirror = await page.evaluate(() => localStorage.getItem('rmu.v1'));
  if (!p['rmu.v1']) throw new Error('nothing in native storage');
  if (p['rmu.v1'] !== mirror) throw new Error('native copy and mirror differ');
});

await step('data saved in the app is kept natively', async () => {
  await page.evaluate(async () => {
    const s = await import('./js/store.js');
    s.addUnit({ label: 'B2', tenantName: 'Ann', rent: 900 });
  });
  await page.waitForFunction(() => (JSON.parse(sessionStorage.getItem('__prefs') || '{}')['rmu.v1'] || '').includes('"B2"'));
});

await step('data survives iOS clearing the web view storage', async () => {
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  const labels = await units();
  if (!labels.includes('B2')) throw new Error('unit lost after localStorage was cleared: ' + JSON.stringify(labels));
  const mirror = await page.evaluate(() => localStorage.getItem('rmu.v1'));
  if (!mirror || !mirror.includes('"B2"')) throw new Error('mirror was not refilled from native storage');
});

// Put one copy in native storage and another in the mirror, then relaunch.
const relaunchWith = async (native, mirror) => {
  await page.evaluate(([n, m]) => {
    const p = JSON.parse(sessionStorage.getItem('__prefs') || '{}');
    p['rmu.v1'] = JSON.stringify(n);
    sessionStorage.setItem('__prefs', JSON.stringify(p));
    localStorage.setItem('rmu.v1', JSON.stringify(m));
  }, [native, mirror]);
  await page.reload({ waitUntil: 'networkidle' });
};
const named = (label, rev) => ({ ...seed, rev, units: [{ ...seed.units[0], label }], bills: [] });

await step('a save that never reached native storage is not undone at launch', async () => {
  // Killed between the two writes: the mirror has the edit, native does not.
  await relaunchWith(named('OLD', 7), named('NEW', 8));
  const labels = await units();
  if (JSON.stringify(labels) !== '["NEW"]') throw new Error('the last edit was lost: ' + JSON.stringify(labels));
  if (!(await prefs())['rmu.v1'].includes('"NEW"')) throw new Error('native storage was not caught up');
});

await step('native storage wins over a stale mirror', async () => {
  await relaunchWith({ ...seed, rev: 20 }, named('STALE', 19));
  const labels = await units();
  if (JSON.stringify(labels) !== '["A1"]') throw new Error('loaded the mirror instead: ' + JSON.stringify(labels));
});

await step('restoring an old backup still counts as the newest save', async () => {
  const revs = await page.evaluate(async s => {
    const { State } = await import('./js/store.js');
    const before = State.data.rev;
    State.replaceAll({ ...s, rev: 1 });
    return { before, after: State.data.rev };
  }, seed);
  if (!(revs.after > revs.before)) throw new Error('went back: ' + JSON.stringify(revs));
});

await step('no service worker is registered in the app', async () => {
  await page.waitForTimeout(400);
  const n = await page.evaluate(async () => (await navigator.serviceWorker?.getRegistrations?.() || []).length);
  if (n) throw new Error(`${n} service worker(s) registered`);
});

await step('Settings points to the App Store instead of checking for updates', async () => {
  await page.goto(BASE + '/index.html#/settings', { waitUntil: 'networkidle' });
  if (await page.$('#check-updates')) throw new Error('update button shown in the app');
  await page.waitForSelector('text=Updates arrive through the App Store.');
  await page.screenshot({ path: SHOT + '/native-settings.png', fullPage: true });
});

await step('a backup goes to the share sheet as a JSON file', async () => {
  await clearLog();
  await page.click('#backup');
  await page.waitForSelector('text=Backup saved');
  const [file] = await log('file');
  const [share] = await log('share');
  if (!/^rental-backup-\d{4}-\d{2}-\d{2}\.json$/.test(file?.path || '')) throw new Error('file name ' + file?.path);
  if (file.directory !== 'CACHE' || file.encoding !== 'utf8') throw new Error('written as ' + JSON.stringify(file));
  if (JSON.parse(file.data).units[0].label !== 'A1') throw new Error('backup contents wrong');
  if (share?.files?.[0] !== `file:///var/mobile/Caches/${file.path}`) throw new Error('shared ' + JSON.stringify(share));
  const stamp = await page.evaluate(async () => (await import('./js/store.js')).State.data.lastBackupAt);
  if (!stamp) throw new Error('backup time not recorded');
});

await step('closing the share sheet does not count as a backup', async () => {
  // The toast stays in the page once shown and only loses .show.
  await page.waitForSelector('.toast.show', { state: 'detached', timeout: 8000 });
  await page.evaluate(async () => {
    const s = await import('./js/store.js');
    s.State.data.lastBackupAt = null;
    s.State.save();
    sessionStorage.setItem('__cancelShare', '1');
  });
  await clearLog();
  await page.click('#backup');
  await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('__log') || '[]').some(x => x.kind === 'share'));
  await page.waitForTimeout(300);
  const stamp = await page.evaluate(async () => (await import('./js/store.js')).State.data.lastBackupAt);
  if (stamp) throw new Error('a cancelled share was recorded as a backup');
  if (await page.$('.toast.show')) throw new Error('claimed the backup was saved: ' + await page.textContent('.toast'));
});

await step('the CSV export goes to the share sheet too', async () => {
  await clearLog();
  await page.click('#csv2');
  await page.waitForSelector('text=CSV exported');
  const [file] = await log('file');
  if (!/^rental-history-.*\.csv$/.test(file?.path || '')) throw new Error('file name ' + file?.path);
  if (!file.data.split('\n')[1]?.startsWith('2026-10,A1,Sarah')) throw new Error('csv rows ' + file.data.slice(0, 120));
});

await step('the invoice image is shared as a PNG file', async () => {
  await clearLog();
  await page.goto(BASE + '/index.html#/invoice/b1', { waitUntil: 'networkidle' });
  await page.click('#share-img');
  await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('__log') || '[]').some(x => x.kind === 'share'));
  const [file] = await log('file');
  const [share] = await log('share');
  if (file.path !== 'invoice-a1-2026-10.png') throw new Error('file name ' + file.path);
  if (file.encoding !== null) throw new Error('an image must be written as base64, not ' + file.encoding);
  const head = Buffer.from(file.data, 'base64').subarray(0, 8).toString('hex');
  if (head !== '89504e470d0a1a0a') throw new Error('not a PNG: ' + head);
  fs.writeFileSync(SHOT + '/native-invoice.png', Buffer.from(file.data, 'base64'));
  if (share.files[0] !== 'file:///var/mobile/Caches/invoice-a1-2026-10.png') throw new Error('shared ' + JSON.stringify(share));
});

await step('the invoice image saves to Photos without the share sheet', async () => {
  await clearLog();
  await page.click('#save-photo');
  await page.waitForSelector('.toast.show:has-text("Saved to Photos")');
  const [photo] = await log('photo');
  if (photo?.name !== 'invoice-a1-2026-10.png') throw new Error('file name ' + photo?.name);
  const head = Buffer.from(photo.data, 'base64').subarray(0, 8).toString('hex');
  if (head !== '89504e470d0a1a0a') throw new Error('not a PNG: ' + head);
  if ((await log('share')).length) throw new Error('opened the share sheet as well');
  if (await page.isVisible('#photo-denied')) throw new Error('claims access is off after saving');
});

await step('a refused Photos permission says how to turn it on', async () => {
  await page.waitForSelector('.toast.show', { state: 'detached', timeout: 8000 });
  await page.evaluate(() => sessionStorage.setItem('__denyPhotos', '1'));
  await page.click('#save-photo');
  await page.waitForSelector('#photo-denied', { state: 'visible' });
  if (await page.$('.toast.show')) throw new Error('claimed something else: ' + await page.textContent('.toast'));
  // "Visible" to the browser includes sitting behind the pinned bar.
  const clear = await page.evaluate(() => {
    const r = document.getElementById('photo-denied').getBoundingClientRect();
    return r.bottom <= document.getElementById('actionbar').getBoundingClientRect().top
      && r.top >= document.getElementById('topbar').getBoundingClientRect().bottom;
  });
  await page.screenshot({ path: SHOT + '/native-photo-denied.png' });
  if (!clear) throw new Error('the message is hidden behind a bar');
  await page.evaluate(() => sessionStorage.removeItem('__denyPhotos'));
  await page.click('#save-photo');
  await page.waitForSelector('#photo-denied', { state: 'hidden' });
});

await step('wiping clears native storage, so nothing comes back on relaunch', async () => {
  await page.goto(BASE + '/index.html#/settings', { waitUntil: 'networkidle' });
  await page.click('#wipe');
  await page.waitForTimeout(300);
  await page.waitForFunction(() => !(JSON.parse(sessionStorage.getItem('__prefs') || '{}')['rmu.v1'] || '').includes('"A1"'));
  await page.reload({ waitUntil: 'networkidle' });
  const labels = await units();
  if (labels.length) throw new Error('wiped units came back: ' + JSON.stringify(labels));
});

await browser.close();
console.log(`\n--- errors (${errors.length}) ---`);
errors.forEach(e => console.log(e));
process.exit(errors.length ? 1 : 0);
