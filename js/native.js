/* The iPhone app is this same code running inside a native shell (Capacitor,
   see ios/ and README). The shell injects window.Capacitor, with each native
   plugin ready to call under Capacitor.Plugins, before any page script runs.
   In a browser none of that exists, isNative is false, and nothing here is
   used — so the web app keeps no dependencies and no build step. */

const cap = window.Capacitor;

export const isNative = !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());

const plugin = name => (isNative && cap.Plugins && cap.Plugins[name]) || null;

/* ---------- storage ----------
   iOS may clear a web view's localStorage when the phone runs short of space,
   and storage is the only copy of a user's data. In the app the real copy goes
   to the Preferences plugin (UserDefaults: kept until the app is deleted, and
   included in iCloud and computer backups). localStorage stays as a working
   mirror so the rest of the app can go on reading it synchronously. */

export async function nativeRead(key) {
  const prefs = plugin('Preferences');
  if (!prefs) return null;
  const { value } = await prefs.get({ key });
  return value ?? null;
}

// Writes go through one queue so a slow write can never land after a newer one.
let queue = Promise.resolve();
export function nativeWrite(key, text) {
  const prefs = plugin('Preferences');
  if (!prefs) return queue;
  queue = queue
    .then(() => (text === null ? prefs.remove({ key }) : prefs.set({ key, value: text })))
    .catch(err => console.error('Could not keep a native copy', err));
  return queue;
}

/* ---------- files ----------
   A web view cannot download, so a file goes to the app's cache folder and
   then to the share sheet, where "Save to Files", AirDrop, Mail and chat apps
   all live. Resolves 'shared' or 'cancelled'. */

export async function shareFile(name, data, { base64 = false } = {}) {
  const fs = plugin('Filesystem');
  const share = plugin('Share');
  if (!fs || !share) throw new Error('Native file sharing is not available');

  const { uri } = await fs.writeFile({
    path: name,
    data,
    directory: 'CACHE',
    ...(base64 ? {} : { encoding: 'utf8' })
  });

  try {
    await share.share({ files: [uri], dialogTitle: name });
    return 'shared';
  } catch (err) {
    // The plugin rejects a dismissed share sheet with this message.
    if (/cancel/i.test(String(err?.message || err))) return 'cancelled';
    throw err;
  }
}

/* ---------- photos ----------
   Our own plugin, in ios/App/App/PhotosPlugin.swift. It asks for permission to
   add photos and nothing more. Resolves 'saved', or 'denied' when the user has
   turned that permission down: iOS asks once, so only Settings can undo it. */

export async function savePhoto(name, base64) {
  const photos = plugin('Photos');
  if (!photos) throw new Error('Saving to Photos is not available');
  try {
    await photos.saveImage({ name, data: base64 });
    return 'saved';
  } catch (err) {
    if (err?.code === 'DENIED') return 'denied';
    throw err;
  }
}
