# Working in this repository

A phone-first web app for billing rental units for rent plus metered
electricity and water. No framework, no build step, no dependencies — edit a
file and reload. See `README.md` for what it does and how it is set up.

The same files also ship as an iPhone app, inside a Capacitor shell in `ios/`.
`package.json` exists only for that shell; the web app still has no
dependencies. `js/native.js` holds everything that differs inside the app.

## Branching and releases

`main` is what GitHub Pages serves, so it is the live app.

Development happens on this session's `claude/*` branch. **After pushing work
there, fast-forward `main` to the same commit and push it**, otherwise the
published site silently falls behind what was just changed:

```sh
git push -u origin <working-branch>
git branch -f main <working-branch> && git push origin main
```

Both branches should point at the same commit when a change is finished.

## Before pushing

**Bump `CACHE` in `sw.js` and `APP_VERSION` in `js/store.js` together**
(`vN` → `vN+1`) in the same commit as any change to `index.html`, `styles.css`
or a file under `js/`. Without the cache bump the service worker keeps serving
the cached copy and nobody sees the change; `tests/version.test.mjs` fails if
the two drift apart. The version shows at the foot of Settings, which is how a
user reports which build they are actually running.

Run all the suites; they drive the real app in Chromium at phone size:

```sh
npx http-server -p 8765 -s .        # app suites
npx http-server -p 8766 -s -c-1 .   # update suite needs caching off
OUT_DIR=/tmp/out node tests/app.test.mjs
OUT_DIR=/tmp/out node tests/backup.test.mjs
OUT_DIR=/tmp/out node tests/i18n.test.mjs
OUT_DIR=/tmp/out node tests/native.test.mjs
node tests/update.test.mjs
node tests/version.test.mjs    # no server needed
```

Read the screenshots they write to `OUT_DIR`. Two real bugs in this repo were
visible there while every assertion passed.

## Things that bite

- **A class that sets `display` beats the `hidden` attribute.** This hid
  nothing twice — a confirmation box that was always open, and a button that
  would not retire — because `.confirm` and `.btn` set a display value.
  `styles.css` now carries a global `[hidden] { display: none !important; }`;
  leave it there.
- **Billing is in arrears, and three things follow from it.** A bill's `month`
  is the usage month; its rent covers `month + 1`; its due date runs from
  `issuedOn`, never from `month`, which would already have passed. The Units
  screen and the new-bill form both anchor on `billingMonth()`, the month just
  gone, not on today's month.
- **Both language blocks in `js/i18n.js` must hold the same keys.** The i18n
  suite fails if an untranslated key reaches the screen, but a key missing from
  one language only shows as English text in a Vietnamese app.
- **Don't use native form controls for anything dated.** `<input type="month">`
  is drawn by the OS in the phone's language, not the app's. The month picker is
  built from two selects for this reason; please don't swap it back.
- **Storage is the only copy of a user's data.** Anything that changes the shape
  of saved data needs a migration in `State.migrate` / `migrateUnit`, not a
  version bump that discards it.
- **Bump the version in three files together**: `CACHE` in `sw.js`,
  `APP_VERSION` in `js/store.js`, and `version.json`. `tests/version.test.mjs`
  fails if any drift. The Settings check compares `version.json` from the
  network against `APP_VERSION`, which is the only comparison a stale cache
  cannot fool.
- **`cache.addAll` in the worker's install must use `new Request(path,
  { cache: 'reload' })`.** Plain `addAll` fetches through the browser's HTTP
  cache, so on a host that holds files for minutes — GitHub Pages holds them
  ten — a new worker fills its brand-new cache with the *previous* version's
  files. The cache name advances, the app does not, and no amount of checking
  for updates helps.
- **An update check can be answered from the browser's HTTP cache.** GitHub
  Pages serves `sw.js` with a ten-minute max-age, and a browser will happily
  answer `registration.update()` from that copy, reporting no update when one
  has shipped. The worker is registered with `updateViaCache: 'none'` and the
  manual check refetches `sw.js` with `cache: 'reload'` first. Don't remove
  either; a check that lies is worse than no check.
- **The service worker must never wait to be asked to activate.** It once held
  back until the page sent it a message, which stranded anyone whose cached
  page predated the code that sends it: the page could not ask, so it was
  served the stale cache on every reload, forever. It now calls `skipWaiting`
  on install, and the page offers a reload afterwards instead.
- Each saved bill snapshots the rent and rates it was created with. Changing a
  rate or a unit's rent must never alter a bill already issued.
- **A unit's bills are a chain: each one's closing readings are the next one's
  opening.** The month picker can reach five years back and two forward, so
  bills do not arrive in order. Two rules follow. The new-bill form recomputes
  its opening from whichever month is *picked*, not the month it opened on, and
  leaves alone any opening that has been typed over. And saving a bill that has
  a later bill after it offers to carry that one on, because a later bill
  written before this one still opens from older readings and the stretch
  between them would be charged twice. Changing a closing reading or deleting a
  bill breaks the same chain and is not covered yet.
- **Nothing a save does may be written before the last question is answered.**
  The overlap question above has three outcomes, so it is an in-app box with a
  button each, not `confirm` — people read Cancel as "take me back", and an
  OK/Cancel box cannot say which of three things Cancel means. Deleting the
  bill a save replaces used to happen before that question, so backing out
  would have destroyed it. All of it now runs in one `commit()` after the last
  answer.
- **A new file under `js/` must also go into the precache list in `sw.js`.**
  Every module is loaded by `import`, so one missing from the cache breaks the
  whole web app offline while working fine online.
- **Never touch `localStorage` directly; go through `State`.** In the iPhone
  app the lasting copy is native storage, and `State.hydrate` settles the two at
  every launch: the one with the higher `rev` (a count of saves) wins. `rev`
  must only ever go up, including across a restore or an erase, or an older copy
  can beat a newer one. Erase-everything once called
  `localStorage.removeItem` itself, which in the app would have brought every
  record back on the next launch. It also left the records in memory, so even
  on the web they stayed on screen and the next save wrote them back.
  `State.wipe` clears all three.
- **Don't `import` anything from `@capacitor/*` in `js/`.** That would need a
  bundler. The shell injects `window.Capacitor.Plugins` before any script runs,
  and `js/native.js` calls the plugins through it.
- **A file leaves the iPhone app through the share sheet, and closing the
  sheet is not a save.** `shareFile` resolves `'cancelled'` for that; the
  backup must not record itself as taken then.
- **Don't remove `NSPhotoLibraryAddUsageDescription` from `Info.plist`.** iOS
  kills an app that adds a photo without it, and *Save Image* in the share sheet
  needs it as much as the Save to Photos button does. Its wording is translated
  in `InfoPlist.xcstrings`, not `js/i18n.js`, because iOS draws that prompt.
- **Never commit a symlink that points outside Git.** Pages packs the whole
  repository and fails on a link to nothing. One into `node_modules`, made by
  `cap sync`, kept the live app on v51 while `main` moved on to v54, and the
  push itself reported no problem. After pushing, check that the live
  `version.json` has changed.
- **The Capacitor CLI needs Node 24.** If the default `node` is older, run it as
  `npx -y node@24 node_modules/.bin/cap sync ios`. Nothing can build or run the
  Xcode project off a Mac; `tests/native.test.mjs` stands in for the shell.
- **Don't write a fixed month into a test.** The suites create bills for
  `billingMonth()`, which moves every month; a test that named November 2026 as
  "the month after the first bill" broke the day December began.
