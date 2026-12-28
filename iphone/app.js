// The map list: imports FLEX export zips, stores them on the phone, opens them.
// sw.js serves the stored files back to the viewer.
'use strict';

const MAP_CACHE = 'flex-maps';
const REQUIRED_FILES = ['terrain.glb', 'caves.json'];
const SKIPPED_FILES = /^(viewer\.html|serve\.(bat|sh))$/;   // only for opening the zip on a computer

const $ = id => document.getElementById(id);
const mapUrl = (id, file) => new URL(`maps/${id}/${file}`, document.baseURI).href;
const megabytes = bytes => (bytes / 1048576).toFixed(1) + ' MB';

function setStatus(message) {
  $('status').textContent = message;
  $('status').hidden = !message;
}

// ── Stored maps ─────────────────────────────────────────────────────────────
async function listMaps() {
  const cache = await caches.open(MAP_CACHE);
  const infoRequests = (await cache.keys()).filter(request => request.url.endsWith('/map.json'));
  const maps = await Promise.all(infoRequests.map(async request => (await cache.match(request)).json()));
  return maps.sort((a, b) => b.importedAt - a.importedAt);
}

async function deleteMap(id) {
  const cache = await caches.open(MAP_CACHE);
  const files = (await cache.keys()).filter(request => request.url.startsWith(mapUrl(id, '')));
  await Promise.all(files.map(request => cache.delete(request)));
}

/** Reads a stored file back: nobody should learn underground that saving it had failed. */
async function assertStored(id, file, size) {
  const stored = await caches.match(mapUrl(id, file));
  if (!stored || (await stored.blob()).size !== size) throw new Error(`This phone did not save ${file}. Try again.`);
}

/** Unpacks an export into storage. map.json is written last, so a map is only listed once it is complete. */
async function storeMap(zipFile) {
  const entries = await listZip(zipFile);
  if (entries.has('update.json')) {
    throw new Error('That zip only holds changes to a map. Export the full map and import that instead.');
  }
  if (REQUIRED_FILES.some(name => !entries.has(name))) {
    throw new Error(entries.has('viewer.html')
      ? 'This export was made by an older version of FLEX. Export the map again and import the new zip.'
      : 'That zip is not a full FLEX map export.');
  }

  const id = crypto.randomUUID();
  // Everything beside the viewer is map data. libs/ is left out: the app has its own.
  const files = [...entries.keys()].filter(name => !name.includes('/') && !SKIPPED_FILES.test(name));
  const cache = await caches.open(MAP_CACHE);
  try {
    let name = '', size = 0;
    for (const file of files) {
      setStatus(`Importing ${file}…`);
      const blob = await readZipEntry(zipFile, entries.get(file));
      if (file === 'caves.json') name = (JSON.parse(await blob.text()).meta || {}).name;
      await cache.put(mapUrl(id, file), new Response(blob));
      await assertStored(id, file, blob.size);
      size += blob.size;
    }
    const info = { id, name: name || zipFile.name.replace(/\.zip$/i, ''), files, size, importedAt: Date.now() };
    const infoBlob = new Blob([JSON.stringify(info)]);
    await cache.put(mapUrl(id, 'map.json'), new Response(infoBlob));
    await assertStored(id, 'map.json', infoBlob.size);
    return info;
  } catch (error) {
    await deleteMap(id);
    if (error.name === 'QuotaExceededError') throw new Error('There is not enough free space on this phone.');
    throw error;
  }
}

async function importMap(zipFile) {
  $('import').disabled = true;
  try {
    const before = await listMaps();
    const added = await storeMap(zipFile);
    const older = before.filter(map => map.name === added.name);
    if (older.length && confirm(`Replace the older “${added.name}”? Your notes and tracks are kept. Cancel keeps both maps.`)) {
      await Promise.all(older.map(map => deleteMap(map.id)));
    }
    await showMaps();
    setStatus(`${added.name} is ready to use offline.`);
  } catch (error) {
    setStatus('Import failed. ' + error.message);
  } finally {
    $('import').disabled = false;
  }
}

// ── Page ────────────────────────────────────────────────────────────────────
function mapRow(map) {
  const link = document.createElement('a');
  link.href = mapUrl(map.id, 'viewer.html');
  const name = document.createElement('strong');
  name.textContent = map.name;
  const details = document.createElement('small');
  details.textContent = `${megabytes(map.size)}, imported ${new Date(map.importedAt).toLocaleDateString()}`;
  link.append(name, details);

  const remove = document.createElement('button');
  remove.textContent = 'Delete';
  remove.addEventListener('click', async () => {
    if (!confirm(`Delete ${map.name} from this phone?`)) return;
    await deleteMap(map.id);
    showMaps();
  });

  const row = document.createElement('div');
  row.className = 'map';
  row.append(link, remove);
  return row;
}

async function showMaps() {
  const maps = await listMaps();
  if (maps.length) { $('maps').replaceChildren(...maps.map(mapRow)); return; }
  const empty = document.createElement('p');
  empty.textContent = 'No maps yet. In FLEX on a computer, use Export to make a portable viewer. ' +
    'Send the zip to this phone, save it to Files, then import it here.';
  $('maps').replaceChildren(empty);
}

async function start() {
  const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  $('install').hidden = installed;
  $('import').addEventListener('click', () => $('zip').click());
  $('zip').addEventListener('change', () => {
    const [zipFile] = $('zip').files;
    if (zipFile) importMap(zipFile).then(() => { $('zip').value = ''; });
  });

  if (!('serviceWorker' in navigator) || !('DecompressionStream' in window)) {
    setStatus('This needs iOS 16.4 or newer, opened over https.');
    return;
  }
  // Only the first visit has to wait. After that the phone has the app, and register() can hang
  // behind an update check for as long as the computer that hosts the app does not answer.
  const registering = navigator.serviceWorker.register('sw.js');
  if (navigator.serviceWorker.controller) registering.catch(() => {});   // offline: keep the app we have
  else { await registering; await navigator.serviceWorker.ready; }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();   // ask iOS not to clear maps
  if (!(await caches.match(new URL('viewer.html', document.baseURI)))) throw new Error('This phone did not save the app. Reload to try again.');
  await showMaps();
  setStatus('Ready. This app now works without a connection.');
  $('import').disabled = false;
}

start().catch(error => setStatus('Could not set up offline use. ' + error.message));
