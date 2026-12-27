// The Leads and Rigging spreadsheets and the list of files: Google sign-in, reading a project's Google Sheets, and sending changes back to them.
//
// Who signs in: each person, once per computer, in their own browser. FLEX asks Google for one permission,
// drive.file: only the files the person picks on Google's own page. It cannot see the rest of their Drive.
// What is written, and how a change made in two places is settled: "Sending changes" below.
//
//   user_files/google_app.json      the Google app FLEX signs in with (client id + secret of a "Desktop app" client, made
//                                   once by the project's owner and handed to friends; help.html#leadsheet)
//   user_files/google_signin.json   this person's sign-in (refresh token). Neither is sent to the browser, logged,
//                                   put in a project folder or in git.
//   user_files/sheets/<id>.json     the leads as last read, shown when Google can't be reached
//   user_files/sheets/<id>.waiting.json   changes made here that are not in the spreadsheet yet
//   user_files/sheets/<id>.rigging.…      the same for a Rigging spreadsheet (one file can hold both lists, each in its tab)
//   user_files/sheets/<id>.files.…        and for the list of the project's files
//
// API, only from the computer FLEX runs on (/api/google/<rest>):
//   GET  status                → { app, signedIn }
//   POST app       {text}      the client file's contents; {remove: true} forgets the app and the sign-in
//   POST start     {sheet?}    → { url, state }: Google's page, with that one spreadsheet offered, or all of them
//   GET  picked?state=         → { state: 'waiting' | 'done' | 'failed', sheet?: { id }, error? }
//   POST signout               → { app, signedIn }: forgotten here and at Google
//   GET  leads?sheet=&fresh=   → { sheet, title, tab, gid, at, leads, … (flexlib readLeadSheet) } and, when it is an older
//                                copy, { old: true, error, code }. code: 'signin' | 'access' | 'app' | 'sheet' | 'offline';
//                                waiting: the changes not sent yet (see "Sending changes")
//   POST change    {sheet, who, fields, base, was} a lead's changed fields; {sheet, who, fields, add: {cave, station}} a
//                              new one. Kept on disk first, then sent → as GET leads
//   leads, change and drop take kind=rigging or kind=files (in the address, or in what is posted) for the Rigging spreadsheet or the list of files
//   GET gear, POST gear-change, POST gear-drop: the Inventory spreadsheet, in google_gear.js
//   POST drop      {sheet, qid} forgets a change that could not be sent; {…, again: true} tries it once more → as GET leads
'use strict';
const fs = require('fs'), path = require('path'), http = require('http'), https = require('https'), crypto = require('crypto');
const FL = require('./viewer_build/libs/flexlib.js');

const DIR = process.env.FLEX_GOOGLE_DIR || path.join(__dirname, 'user_files');
const APP_FILE = path.join(DIR, 'google_app.json'), SIGN_FILE = path.join(DIR, 'google_signin.json'), CACHE = path.join(DIR, 'sheets');
// Tests point these at a stand-in for Google.
const AUTH = process.env.FLEX_GOOGLE_AUTH || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = process.env.FLEX_GOOGLE_TOKEN || 'https://oauth2.googleapis.com/token';
const REVOKE = process.env.FLEX_GOOGLE_REVOKE || 'https://oauth2.googleapis.com/revoke';
const SHEETS = process.env.FLEX_GOOGLE_SHEETS || 'https://sheets.googleapis.com/v4/spreadsheets';
const SCOPE = 'https://www.googleapis.com/auth/drive.file', SHEET_TYPE = 'application/vnd.google-apps.spreadsheet';
const ID_RE = /^[A-Za-z0-9_-]{10,120}$/;
const PICK_MS = 10 * 60000;            // Google's page may be answered this long
const RETRY_MS = +process.env.FLEX_GOOGLE_RETRY_MS || 60000, CHECK_MS = +process.env.FLEX_GOOGLE_CHECK_MS || 45000;   // waiting changes are tried again this often; a new line is looked at once more after this
const REUSE_MS = 20000;                // read this recently: the same answer, however many windows ask

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
function writeJson(f, o) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(o), { mode: 0o600 });
  fs.renameSync(tmp, f);
}
const forget = f => { try { fs.unlinkSync(f); } catch (e) { if (e.code !== 'ENOENT') throw e; } };
const bad = (message, code) => Object.assign(new Error(message), { code });

// ── Requests to Google ───────────────────────────────────────────────────────
function request(method, address, { form, token, json } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(address), text = form ? new URLSearchParams(form).toString() : json ? JSON.stringify(json) : '';
    const headers = { Accept: 'application/json', 'User-Agent': 'FLEX' };
    if (text) { headers['Content-Type'] = form ? 'application/x-www-form-urlencoded' : 'application/json'; headers['Content-Length'] = Buffer.byteLength(text); }
    if (token) headers.Authorization = 'Bearer ' + token;
    const away = () => reject(bad('Google can’t be reached right now', 'offline'));
    const req = (u.protocol === 'http:' ? http : https).request(u, { method, headers, timeout: 20000 }, res => {
      const parts = [];
      res.on('data', c => parts.push(c));
      res.on('error', away);
      res.on('end', () => { let o = null; try { o = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch (_) {} resolve({ status: res.statusCode, o: o || {} }); });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', away);
    req.end(text);
  });
}

// ── The app and the sign-in ──────────────────────────────────────────────────
const app = () => { const a = readJson(APP_FILE); return a && a.id ? a : null; };
const signedIn = () => { const s = readJson(SIGN_FILE), a = app(); return s && s.refresh && a && s.app === a.id ? s : null; };
const status = () => ({ app: !!app(), signedIn: !!signedIn() });
let access = null;                     // { token, until, refresh }: only in memory

/** The client file downloaded from Google: {"installed": {client_id, client_secret, …}}. */
function setApp(text) {
  let o = null; try { o = JSON.parse(text); } catch (_) {}
  if (o && o.web) throw bad('That file is for a website. Make a client of the type “Desktop app” and use its file.');
  const c = (o && o.installed) || {};
  if (!/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/.test(c.client_id || '')) throw bad('That is not the file Google gives for a “Desktop app” client.');
  writeJson(APP_FILE, { id: c.client_id, secret: String(c.client_secret || '') });
}
async function token(again) {
  const a = app(), s = signedIn();
  if (!a) throw bad('Google sign-in isn’t set up on this computer', 'signin');
  if (!s) throw bad('Sign in to Google to read the spreadsheet', 'signin');
  if (!again && access && access.refresh === s.refresh && access.until > Date.now()) return access.token;
  const r = await request('POST', TOKEN, { form: Object.assign({ client_id: a.id, refresh_token: s.refresh, grant_type: 'refresh_token' }, a.secret ? { client_secret: a.secret } : {}) });
  if (r.status !== 200 || !r.o.access_token) {
    if (r.status >= 500 || r.status === 429) throw bad('Google can’t answer right now', 'offline');
    if (r.o.error === 'invalid_grant') throw bad('The Google sign-in has ended. Sign in again', 'signin');
    throw bad('Google refused FLEX’s sign-in app: ' + (r.o.error_description || r.o.error || r.status), 'app');
  }
  keep(r.o, s.refresh);
  return access.token;
}
function keep(o, refresh) { access = { token: o.access_token, refresh, until: Date.now() + Math.max(30, (o.expires_in || 3600) - 120) * 1000 }; }

// ── Google's page: sign in and pick the spreadsheet ──────────────────────────
// Google sends the browser back to a small listener on this computer that exists only while a pick is open.
const picks = new Map();               // state → { state, sheet, error, close }
const PAGE = (title, text) => `<!DOCTYPE html><meta charset="utf-8"><title>FLEX</title><body style="font:16px system-ui,sans-serif;background:#14181a;color:#e8ece9;display:grid;place-items:center;height:90vh;text-align:center"><div><h1 style="font-size:22px">${title}</h1><p>${text}</p></div>`;
function start(sheet) {
  const a = app();
  if (!a) throw bad('Google sign-in isn’t set up on this computer', 'signin');
  const b64 = b => b.toString('base64url'), state = b64(crypto.randomBytes(24)), verifier = b64(crypto.randomBytes(48));
  picks.forEach(p => p.close());       // one at a time: the last one asked for
  picks.clear();
  return new Promise((resolve, reject) => {
    const pick = { state: 'waiting' };
    let back = null, used = false;
    const srv = http.createServer(async (req, res) => {
      const q = new URL(req.url, 'http://127.0.0.1').searchParams;
      const say = (code, title, text) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', Connection: 'close' }); res.end(PAGE(title, text)); };
      if (req.method !== 'GET' || q.get('state') !== state || used) return say(404, 'Nothing here', 'Start again from FLEX.');
      used = true;
      try {
        if (q.get('error')) throw bad(q.get('error') === 'access_denied' ? 'You closed Google’s page without picking a spreadsheet' : 'Google said: ' + String(q.get('error')).slice(0, 80));
        const r = await request('POST', TOKEN, { form: Object.assign({ client_id: a.id, code: q.get('code') || '', code_verifier: verifier, redirect_uri: back, grant_type: 'authorization_code' }, a.secret ? { client_secret: a.secret } : {}) });
        if (r.status !== 200 || !r.o.access_token) throw bad('Google refused the sign-in: ' + (r.o.error_description || r.o.error || r.status));
        const old = signedIn(), refresh = r.o.refresh_token || (old && old.refresh);
        if (!refresh) throw bad('Google gave no lasting sign-in. Try again');
        if (!String(r.o.scope || SCOPE).split(' ').includes(SCOPE)) throw bad('Google was not allowed to share the spreadsheet with FLEX. Try again and allow it');
        const ids = String(q.get('picked_file_ids') || '').split(',').map(s => s.trim()).filter(s => ID_RE.test(s));
        writeJson(SIGN_FILE, { app: a.id, refresh, at: new Date().toISOString() });
        keep(r.o, refresh);
        if (!ids.length) throw bad('No spreadsheet was picked');
        if (sheet && !ids.includes(sheet)) throw bad('That is another spreadsheet than the one this project uses');
        pick.sheet = { id: sheet || ids[0] }; pick.state = 'done';
        say(200, 'Done', 'You can close this tab and go back to FLEX.');
      } catch (e) { pick.state = 'failed'; pick.error = e.message; say(200, 'That didn’t work', e.message.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)); }
      stop();
    });
    const stop = () => { clearTimeout(timer); srv.close(); };
    const timer = setTimeout(() => { if (pick.state === 'waiting') { pick.state = 'failed'; pick.error = 'Google’s page was open too long. Try again'; } stop(); }, PICK_MS);
    if (timer.unref) timer.unref();
    pick.close = stop;
    srv.on('error', e => { clearTimeout(timer); reject(e); });
    srv.listen(0, '127.0.0.1', () => {
      if (srv.unref) srv.unref();
      back = `http://127.0.0.1:${srv.address().port}`;
      picks.set(state, pick);
      const u = new URL(AUTH), p = { client_id: a.id, scope: SCOPE, redirect_uri: back, response_type: 'code', access_type: 'offline', prompt: 'consent', trigger_onepick: 'true', mimetypes: SHEET_TYPE,
        state, code_challenge: b64(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256' };
      if (sheet) p.file_ids = sheet;
      Object.keys(p).forEach(k => u.searchParams.set(k, p[k]));
      resolve({ url: u.toString(), state });
    });
  });
}
async function signOut() {
  const s = readJson(SIGN_FILE);
  forget(SIGN_FILE); access = null; last.clear(); gear.clear();
  if (s && s.refresh) await request('POST', REVOKE, { form: { token: s.refresh } }).catch(() => {});       // forgotten here either way
}

// ── Reading ──────────────────────────────────────────────────────────────────
async function get(address, send) {
  const go = async again => request(send ? 'POST' : 'GET', address, { token: await token(again), json: send });
  let r = await go(false);
  if (r.status === 401) r = await go(true);
  if (r.status === 200) return r.o;
  const e = r.o.error || {}, why = JSON.stringify(e.details || '') + (e.message || '');
  if (r.status === 401) throw bad('The Google sign-in has ended. Sign in again', 'signin');
  if (r.status === 429 || r.status >= 500) throw bad('Google can’t answer right now', 'offline');
  if (/SERVICE_DISABLED|has not been used in project|accessNotConfigured/.test(why)) throw bad('The Google Sheets API is not turned on for FLEX’s Google app', 'app');
  if (r.status === 400 && /not supported for this document|Office file/i.test(why)) throw bad('That is an Excel file. In Google Sheets, use File › Save as Google Sheets and pick the new one', 'sheet');
  if (send && /protected/i.test(why)) throw bad('Those cells are protected in the spreadsheet', 'line');
  if (send && r.status === 403) throw bad('This Google account may look at the spreadsheet but not change it', 'look');
  if (r.status === 403 || r.status === 404) throw bad('FLEX can’t open the spreadsheet with this Google account. Pick it again', 'access');
  throw bad('Google said ' + r.status + (e.message ? ': ' + e.message : ''), 'sheet');
}
const quoted = t => `'${String(t).replace(/'/g, "''")}'`;
// The two lists read and written line by line (flexlib LISTS). ext: in the names of their files here.
const LEADS = Object.assign({ ext: '', tab: 'leads', word: /lead/i, none: 'No list of leads in that spreadsheet. FLEX looks for a line of headings with Cave, Station and Status' }, FL.LISTS.leads);
const RIGS = Object.assign({ ext: '.rigging', tab: 'rigging', word: /rig/i, none: 'No rigging notes in that spreadsheet. FLEX looks for a line of headings with Cave, Station and Rope or Drop' }, FL.LISTS.rigging);
// The list of a project's files (flexlib FILE_LIST): the "All files" tab of its Overview spreadsheet.
const FILES = Object.assign({ ext: '.files', tab: 'all files', word: /file/i, none: 'No list of files in that spreadsheet. FLEX looks for a line of headings with File and Caves or About' }, FL.FILE_LIST);
const kindOf = k => (k === 'rigging' ? RIGS : k === 'files' ? FILES : LEADS);
[LEADS, RIGS, FILES].forEach(K => { K.keys = K.fields.map(f => f.k); K.label = Object.fromEntries(K.fields.map(f => [f.k, f.label.replace(/(,| \().*$/, '')])); });
/** The tab with the list: { title, tab: its properties and filters, rows, L: flexlib readSheet }. */
async function openSheet(K, id) {
  const o = await get(`${SHEETS}/${id}?fields=${encodeURIComponent('properties.title,sheets(properties(sheetId,title,hidden,sheetType,gridProperties),basicFilter,filterViews,tables(tableId,range))')}`);
  const tabs = (o.sheets || []).map(s => Object.assign({ s }, s.properties)).filter(s => !s.hidden && (!s.sheetType || s.sheetType === 'GRID'));
  const rank = s => (s.title.trim().toLowerCase() === K.tab ? 0 : K.word.test(s.title) ? 1 : 2);
  tabs.sort((a, b) => rank(a) - rank(b));
  for (const t of tabs.slice(0, 5)) {
    const v = await get(`${SHEETS}/${id}/values/${encodeURIComponent(quoted(t.title))}`);
    const L = FL.readSheet(v.values || [], K);
    if (L) return { title: (o.properties || {}).title || 'Spreadsheet', tab: t, rows: v.values, L };
  }
  throw bad(K.none, 'sheet');
}
/** The caves an Overview spreadsheet lists (its "Caves" tab), for a project that hasn't got them yet: names, or none. */
async function cavesOf(id) {
  const o = await get(`${SHEETS}/${id}?fields=${encodeURIComponent('sheets(properties(title,hidden,sheetType))')}`);
  const t = (o.sheets || []).map(s => s.properties).find(p => !p.hidden && (!p.sheetType || p.sheetType === 'GRID') && /^(caves|cave list)$/i.test(p.title.trim()));
  if (!t) return [];
  return FL.readCaveSheet((await get(`${SHEETS}/${id}/values/${encodeURIComponent(quoted(t.title))}`)).values || []) || [];
}
const answer = (id, B) => Object.assign({ sheet: id, title: B.title, tab: B.tab.title, gid: B.tab.sheetId, at: new Date().toISOString() }, B.L);
const running = new Map(), last = new Map();
async function leads(id, fresh, K = LEADS) {
  const key = id + K.ext, file = path.join(CACHE, key + '.json'), was = last.get(key);
  if (!fresh && was && Date.now() - was.t < REUSE_MS) return withWaiting(K, was.o);
  if (running.has(key)) return running.get(key);
  const go = (async () => {
    let o;
    try { o = answer(id, await inTurn(id, () => flush(K, id))); writeJson(file, o); }
    catch (e) {
      if (!e.code || !/^(signin|access|app|sheet|offline)$/.test(e.code)) throw e;
      o = Object.assign({ sheet: id, leads: [] }, readJson(file), { old: true, error: e.message, code: e.code });
    }
    last.set(key, { t: Date.now(), o });
    return withWaiting(K, o);
  })();
  running.set(key, go);
  try { return await go; } finally { running.delete(key); }
}

// ── Sending changes ──────────────────────────────────────────────────────────
// The spreadsheet is the main copy. A change made in FLEX is kept on disk, then sent as soon as Google can be reached.
//   - Only the cells of the fields that changed are written, never a whole line. Nothing is ever deleted or moved.
//   - Changed in the spreadsheet meanwhile: other fields combine; for the same field the spreadsheet's stays, and FLEX's goes
//     in Notes as "check this".
//   - A line is known by its FLEX ID; one without (typed by hand) by its contents, and gets an ID with its first change.
//   - If FLEX can't tell which line it is, it writes nothing and says so (state 'stuck'), and the person decides.
// The first change adds three columns after the last heading: Recently added, Notes, FLEX ID (hidden). The tab's filters are
// widened over them, so sorting with a filter keeps each line together.
const NEW_COLS = [['recent', 'Recently added'], ['notes', 'Notes'], ['id', 'FLEX ID']];
const waitFile = (K, id) => path.join(CACHE, id + K.ext + '.waiting.json');
const waiting = (K, id) => { const w = readJson(waitFile(K, id)); return Array.isArray(w) ? w : []; };
const saveWaiting = (K, id, w) => (w.length ? writeJson(waitFile(K, id), w) : forget(waitFile(K, id)));
// Leads and changes that came from the project's log (a phone's) carry `from`: { lead, upto }. held: the ones still here;
// sent: those done, kept a while so the page can note it in the log even if it was closed meanwhile.
const sentFile = (K, id) => path.join(CACHE, id + K.ext + '.sent.json');
const sent = (K, id) => { const s = readJson(sentFile(K, id)); return Array.isArray(s) ? s : []; };
const saveSent = (K, id, c) => { if (c.from) writeJson(sentFile(K, id), sent(K, id).concat(c.from).slice(-500)); };
const withWaiting = (K, o) => { const w = waiting(K, o.sheet); return Object.assign({}, o, { waiting: w.filter(c => c.state !== 'check'), held: w.filter(c => c.from).map(c => c.from.lead), sent: sent(K, o.sheet) }); };
const turns = new Map();               // one at a time for each spreadsheet
function inTurn(id, f) { const p = (turns.get(id) || Promise.resolve()).then(f, f); turns.set(id, p.catch(() => {})); return p; }
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
const letters = n => { let s = ''; for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
const same = (a, b) => { const n = v => (v == null || v === '' || (Array.isArray(v) && !v.length) ? null : Array.isArray(v) ? v.map(String).sort() : String(v)); return JSON.stringify(n(a)) === JSON.stringify(n(b)); };
const lower = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

function cleanFields(K, o) {
  const out = {};
  K.keys.forEach(k => {
    if (!o || !(k in o)) return;
    const v = o[k], t = x => String(x).replace(/\s+/g, ' ').trim().slice(0, 2000);
    out[k] = v == null ? null : Array.isArray(v) ? v.slice(0, 30).map(t).filter(Boolean) : typeof v === 'number' && isFinite(v) ? v : t(v);
  });
  return out;
}
function keepChange(K, o) {
  const t = (x, n) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim().slice(0, n), w = waiting(K, o.sheet);
  const c = { qid: crypto.randomBytes(8).toString('hex'), t: new Date().toISOString(), day: today(), who: t(o.who, 60) || 'someone', state: 'waiting', fields: cleanFields(K, o.fields) };
  if (o.from) {
    const f = o.from;
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(f.lead || '') || !Array.isArray(f.upto) || f.upto.length > 500) throw bad('not a lead of the project');
    if (w.some(x => x.from && x.from.lead === f.lead)) return;                                   // already on its way
    c.from = { lead: f.lead, upto: f.upto.map(x => t(x, 400)) };
  }
  if (o.add) {
    c.id = c.from ? c.from.lead : 'f' + crypto.randomBytes(6).toString('hex'); c.add = { cave: t(o.add.cave, 120), station: t(o.add.station, K === FILES ? 200 : 80) };
    if (!c.add.cave && K !== FILES) throw bad('Which cave is it in?');
  } else {
    const was = o.was || {}, mine = was.id && w.find(x => x.add && x.id === was.id && x.state === 'waiting');
    if (mine && !mine.from) { Object.assign(mine.fields, c.fields); return saveWaiting(K, o.sheet, w); }          // its new line isn't sent yet: it goes with these
    c.base = cleanFields(K, o.base); c.was = { id: was.id ? t(was.id, 80) : undefined, row: was.row | 0, cave: t(was.cave, 200), station: t(was.station, 200), fields: cleanFields(K, was.fields) };
  }
  w.push(c); saveWaiting(K, o.sheet, w);
}

/** The line a change is about, or null when there is none or more than one. */
function lineOf(K, leads, was) {
  if (was.id) { const x = leads.find(l => l.id === was.id); if (x) return x; }
  const place = leads.filter(l => lower(l.cave) === lower(was.cave) && lower(l.station) === lower(was.station) && !(was.id && l.id));
  const all = place.filter(l => K.keys.every(k => same(l.fields[k], was.fields[k])));
  if (all.length) return all.find(l => l.row === was.row) || (all.length === 1 ? all[0] : null);
  const named = K === RIGS ? 'where' : K === FILES ? 'link' : 'desc', desc = place.filter(l => same(l.fields[named], was.fields[named]));
  if (desc.length) return desc.length === 1 ? desc[0] : null;
  // Reworded since (a phone's change can be days old): the only one at that station, and most of the rest still as it was.
  const had = K.keys.filter(k => k !== 'status' && k !== named && !same(was.fields[k], null)), still = place.length === 1 && lower(was.station) ? had.filter(k => same(place[0].fields[k], was.fields[k])) : [];
  return still.length >= 2 && still.length * 2 > had.length ? place[0] : null;
}
/** FLEX's columns (three in a list), where they are missing. again: how the spreadsheet is read once more. */
async function addColumns(id, B, cols, again) {
  const need = cols.filter(([k]) => B.L.cols[k] === undefined);
  if (!need.length) return B;
  const g = B.tab.gridProperties || {}, gid = B.tab.sheetId, head = B.L.head - 1, from = B.rows.reduce((m, r) => Math.max(m, (r || []).length), 0), end = from + need.length;
  const range = (r0, r1, c0, c1) => ({ sheetId: gid, startRowIndex: r0, endRowIndex: r1, startColumnIndex: c0, endColumnIndex: c1 }), R = [];
  if (end > g.columnCount) R.push({ appendDimension: { sheetId: gid, dimension: 'COLUMNS', length: end - g.columnCount } });
  R.push({ copyPaste: { source: range(head, head + 1, from - 1, from), destination: range(head, head + 1, from, end), pasteType: 'PASTE_FORMAT' } });
  R.push({ updateCells: { start: { sheetId: gid, rowIndex: head, columnIndex: from }, rows: [{ values: need.map(([, t]) => ({ userEnteredValue: { stringValue: t } })) }], fields: 'userEnteredValue' } });
  need.forEach(([k], i) => { if (k === 'id') R.push({ updateDimensionProperties: { range: { sheetId: gid, dimension: 'COLUMNS', startIndex: from + i, endIndex: from + i + 1 }, properties: { hiddenByUser: true }, fields: 'hiddenByUser' } }); });
  // Filters and tables over the list go on over the new columns. (Another list beside or under it is left alone.)
  const over = r => r && r.endColumnIndex && r.startRowIndex === head && (r.startColumnIndex || 0) < from && r.endColumnIndex < end;
  const wide = f => { const o = Object.assign({}, f, { range: Object.assign({}, f.range, { endColumnIndex: end }) }); if (o.filterSpecs) delete o.criteria; return o; };
  const s = B.tab.s || {};
  if (s.basicFilter && over(s.basicFilter.range)) R.push({ setBasicFilter: { filter: wide(s.basicFilter) } });
  (s.filterViews || []).filter(f => over(f.range)).forEach(f => R.push({ updateFilterView: { filter: wide(f), fields: 'range' } }));
  (s.tables || []).filter(t => over(t.range)).forEach(t => R.push({ updateTable: { table: { tableId: t.tableId, range: wide(t).range }, fields: 'range' } }));
  await get(`${SHEETS}/${id}:batchUpdate`, { requests: R });
  return again();
}
async function writeCells(id, B, row, cells) {
  // A day goes in as if typed, so it becomes a date there; everything else as it is, never read as a formula.
  const day = k => (k === 'rigged' || k === 'date') && /^\d{4}-\d\d-\d\d$/.test(cells[k]);
  for (const [as, keys] of [['USER_ENTERED', Object.keys(cells).filter(day)], ['RAW', Object.keys(cells).filter(k => !day(k))]])
    if (keys.length) await get(`${SHEETS}/${id}/values:batchUpdate`, { valueInputOption: as, data: keys.map(k => ({ range: `${quoted(B.tab.title)}!${letters(B.L.cols[k])}${row}`, values: [[cells[k]]] })) });
}
/** The cells for these fields; `found` is two columns in some spreadsheets (who, and the day). */
function cellsFor(L, fields, now) {
  const out = {}, left = [];
  Object.keys(fields).forEach(k => {
    if (L.cols[k] === undefined) { if (!same(fields[k], null)) left.push(k); return; }
    if (k === 'found' && L.cols.foundOn !== undefined) {
      const v = String(fields.found || ''), on = now && now.foundOn, m = /^(.*?),?\s*(\d{4}-\d\d-\d\d)$/.exec(v);
      if (on && (v === on || v.endsWith(', ' + on))) out.found = v.slice(0, -on.length).replace(/, $/, '');
      else { out.found = m ? m[1] : v; if (m || on) out.foundOn = m ? m[2] : ''; }
      return;
    }
    out[k] = FL.leadSheetCell(L, k, fields[k]);
  });
  return { cells: out, left };
}
const said = (K, L, k, v) => `${K.label[k]} ${FL.leadSheetCell({ feet: [] }, k, v) || '(empty)'}`;
const plus = (old, more) => (!more || String(old || '').includes(more) ? null : [old, more].filter(Boolean).join(' · '));
/** A cell that is calculated is never overwritten. */
async function noFormulas(id, B, row, cells) {
  const v = await get(`${SHEETS}/${id}/values/${encodeURIComponent(`${quoted(B.tab.title)}!${row}:${row}`)}?valueRenderOption=FORMULA`), r = (v.values || [])[0] || [];
  if (Object.keys(cells).some(k => /^=/.test(String(r[B.L.cols[k]] === undefined ? '' : r[B.L.cols[k]])))) throw bad('That cell is calculated in the spreadsheet', 'line');
}
/** One change, on the spreadsheet as just read. → the state it is in now ('done', or 'check': a new line to look at once more). */
async function sendOne(K, id, B, c) {
  const L = B.L, by = `${c.who}, ${c.day}`;
  if (c.add) {
    if (L.leads.some(l => l.id === c.id)) return 'done';                       // sent before, the answer got lost
    const here = L.leads.find(l => l.open && lower(l.cave) === lower(c.add.cave) && lower(l.station) === lower(c.add.station) && (K === LEADS || same(l.fields.where, c.fields.where)));      // (two drops can start at one station)
    if (K === FILES) {
      // Somebody listed that file already: the line gets what it has nothing about, and keeps the rest.
      let all = L.leads.filter(l => FL.sameFile(l.station, c.add.station));
      if (all.length > 1 && c.fields.dir) all = all.filter(l => FL.inFolder(`${c.fields.dir}/x`, l.fields.dir));      // several of that name: the one in its folder
      const x = all.length === 1 && !all[0].id && all[0];
      if (x) {
        const { cells } = cellsFor(L, Object.fromEntries(Object.entries(c.fields).filter(([k, v]) => same(x.fields[k], null) || (k === 'notes' && /^In [^,;.·]+$/i.test(x.fields.notes) && /^In /.test(v)))));       // ("In Inbox": it isn't any more)
        cells.id = FL.sheetIdCell(c.id, x.cave, x.station);
        await noFormulas(id, B, x.row, cells); await writeCells(id, B, x.row, cells);
        return 'done';
      }
    }
    const { cells, left } = cellsFor(L, c.fields), used = B.rows.reduce((m, r, i) => (Object.keys(L.cols).some(k => k !== 'open' && k !== 'no' && String((r || [])[L.cols[k]] || '').trim()) ? i + 1 : m), L.head), row = used + 1;
    if (L.cols.cave !== undefined) cells.cave = c.add.cave;
    Object.assign(cells, { recent: by, id: FL.sheetIdCell(c.id, c.add.cave, L.cols.station === undefined ? '' : c.add.station) });
    if (L.cols.station !== undefined) cells.station = c.add.station; else left.unshift('station');
    if (K === LEADS && !cells.status && L.cols.status !== undefined) cells.status = 'Open';
    const notes = [cells.notes, here && `maybe the same ${K === RIGS ? 'drop' : K === FILES ? 'file' : 'lead'} as another one here`, left.length && left.map(k => (k === 'station' ? 'Station ' + c.add.station : said(K, L, k, c.fields[k]))).join(', ')].filter(Boolean).join(' · ');
    if (notes) cells.notes = notes;
    Object.keys(cells).forEach(k => { if (cells[k] === '') delete cells[k]; });
    const have = (B.tab.gridProperties || {}).rowCount || 0;
    if (row > have) await get(`${SHEETS}/${id}:batchUpdate`, { requests: [{ appendDimension: { sheetId: B.tab.sheetId, dimension: 'ROWS', length: row - have + 20 } }] });
    await noFormulas(id, B, row, cells);
    await writeCells(id, B, row, cells);
    c.row = row; c.sent = Date.now();
    return 'check';
  }
  const x = lineOf(K, L.leads, c.was);
  if (!x) throw bad('FLEX can’t find that line in the spreadsheet any more. It may have been deleted or changed a lot', 'line');
  const put = {}, clash = [];
  Object.keys(c.fields).forEach(k => {
    const mine = c.fields[k], now = x.fields[k];
    if (same(now, mine)) return;
    if (same(now, c.base[k])) put[k] = mine; else clash.push(k);
  });
  const { cells, left } = cellsFor(L, put, x), odd = clash.concat(left);
  if (odd.length) { const n = plus(cells.notes !== undefined ? cells.notes : x.notes, `check this: ${odd.map(k => said(K, L, k, c.fields[k])).join(', ')} (${by})`); if (n) cells.notes = n; }
  if (Object.keys(cells).length) {
    if (!x.id) cells.id = FL.sheetIdCell('f' + crypto.randomBytes(6).toString('hex'), x.cave, x.station);
    await noFormulas(id, B, x.row, cells);
    await writeCells(id, B, x.row, cells);
  }
  return 'done';
}
/** Send what is waiting, oldest first; → the spreadsheet as it is then. Throws (nothing lost) when Google can't be reached. */
async function flush(K, id) {
  let B = await openSheet(K, id), w = waiting(K, id);
  if (!w.length) return B;
  const keepAll = () => saveWaiting(K, id, w);
  // New lines sent a while ago: two computers can pick the same empty line in the same second. If another lead of FLEX's sits
  // where ours went, ours goes again; if it is simply gone, someone deleted it.
  w = w.filter(c => {
    if (c.state !== 'check' || Date.now() - c.sent < CHECK_MS) return true;
    if (B.L.leads.some(l => l.id === c.id)) { saveSent(K, id, c); return false; }
    const there = B.L.leads.find(l => l.row === c.row);
    if (there && there.id) { c.state = 'waiting'; return true; }
    saveSent(K, id, c); return false;
  });
  keepAll();
  for (const c of w.slice()) {
    if (c.state !== 'waiting') continue;
    try {
      B = await addColumns(id, B, NEW_COLS, () => openSheet(K, id));
      c.state = await sendOne(K, id, B, c);
      if (c.state === 'done') { saveSent(K, id, c); w = w.filter(x => x !== c); }
      keepAll();
      B = await openSheet(K, id);
    } catch (e) {
      if (!/^(line|look|sheet)$/.test(e.code || '')) { keepAll(); throw e; }
      c.state = 'stuck'; c.why = e.message; keepAll();
    }
  }
  await tidy(id, B);
  return B;
}
/** "Recently added" marks older than 30 days are cleared, when FLEX is writing anyway. */
async function tidy(id, B) {
  const k = B.L.cols.recent, old = [];
  if (k === undefined) return;
  B.rows.forEach((r, i) => { if (i >= B.L.head && FL.recentIsOld((r || [])[k])) old.push(i + 1); });
  if (old.length) await get(`${SHEETS}/${id}/values:batchUpdate`, { valueInputOption: 'RAW', data: old.slice(0, 200).map(n => ({ range: `${quoted(B.tab.title)}!${letters(k)}${n}`, values: [['']] })) });
}
const retry = setInterval(() => {
  let names = []; try { names = fs.readdirSync(CACHE); } catch (_) {}
  names.forEach(n => { const m = /^([^.]+)(\.rigging|\.files)?\.waiting\.json$/.exec(n), K = kindOf(m && m[2] ? m[2].slice(1) : ''); if (m && ID_RE.test(m[1]) && signedIn() && waiting(K, m[1]).some(c => c.state !== 'stuck')) leads(m[1], true, K).catch(e => console.warn('[sheets]', e.message)); });
}, RETRY_MS);
if (retry.unref) retry.unref();

// The Inventory spreadsheet (google_gear.js) signs in, asks and waits its turn the same way.
const gear = require('./google_gear.js')({ SHEETS, CACHE, ID_RE, CHECK_MS, REUSE_MS, RETRY_MS, get, bad, readJson, writeJson, forget, inTurn, addColumns, tidy, quoted, letters, today, signedIn });

// ── /api/google/<rest> ───────────────────────────────────────────────────────
const LOCAL = /^(127\.|::1$|::ffff:127\.)/, LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
/** Only this computer, and only FLEX's own page: not another website open in the browser. */
function own(req) {
  const h = req.headers || {}, o = h.origin;
  if (!LOCAL.test(String((req.socket && req.socket.remoteAddress) || '')) || !LOCAL_HOST.test(h.host || '')) return false;
  if (h['sec-fetch-site'] && h['sec-fetch-site'] !== 'same-origin') return false;
  return !o || o === 'http://' + h.host;
}
function body(req, max = 65536) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', c => { s += c; if (s.length > max) { reject(bad('too long')); req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch (_) { reject(bad('not JSON')); } });
    req.on('error', reject);
  });
}
async function handle(req, res, rest, q = {}) {
  const json = (o, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (!own(req)) return json({ error: 'only on the computer FLEX runs on' }, 403);
  try {
    const at = req.method + ' ' + rest;
    if (at === 'GET status') return json(status());
    if (at === 'POST app') {
      const o = await body(req);
      if (o.remove) { await signOut(); forget(APP_FILE); } else { setApp(String(o.text || '')); last.clear(); gear.clear(); }
      return json(status());
    }
    if (at === 'POST start') { const o = await body(req); if (o.sheet && !ID_RE.test(o.sheet)) throw bad('not a spreadsheet id'); return json(await start(o.sheet || null)); }
    if (at === 'GET picked') { const p = picks.get(q.state); return json(p ? { state: p.state, sheet: p.sheet, error: p.error } : { state: 'failed', error: 'Start again' }); }
    if (at === 'POST signout') { await signOut(); return json(status()); }
    if (at === 'GET leads') { if (!ID_RE.test(q.sheet || '')) throw bad('not a spreadsheet id'); return json(await leads(q.sheet, q.fresh === '1', kindOf(q.kind))); }
    if (at === 'GET caves') { if (!ID_RE.test(q.sheet || '')) throw bad('not a spreadsheet id'); return json({ caves: await cavesOf(q.sheet) }); }
    if (at === 'GET gear') { if (!ID_RE.test(q.sheet || '')) throw bad('not a spreadsheet id'); return json(await gear.read(q.sheet, q.fresh === '1')); }
    if (at === 'POST gear-change' || at === 'POST gear-drop') { const o = await body(req, 4 << 20); if (!ID_RE.test(o.sheet || '')) throw bad('not a spreadsheet id'); return json(await gear.change(o, rest === 'gear-drop')); }
    if (at === 'POST change' || at === 'POST drop') {
      const o = await body(req, 4 << 20), K = kindOf(o.kind);
      if (!ID_RE.test(o.sheet || '')) throw bad('not a spreadsheet id');
      if (rest === 'drop') await inTurn(o.sheet, () => saveWaiting(K, o.sheet, waiting(K, o.sheet).filter(c => c.qid !== o.qid || (o.again && Object.assign(c, { state: 'waiting', why: undefined })))));
      else await inTurn(o.sheet, () => (Array.isArray(o.list) ? o.list.slice(0, 1000).forEach(x => keepChange(K, Object.assign({}, x, { sheet: o.sheet }))) : keepChange(K, o)));
      while (running.has(o.sheet + K.ext)) await running.get(o.sheet + K.ext).catch(() => {});       // a read under way began before this change
      return json(await leads(o.sheet, true, K));
    }
    return json({ error: 'not found' }, 404);
  } catch (e) { return json({ error: e.message, code: e.code }, 400); }
}

module.exports = { handle, leads, start, setApp, status, signOut, APP_FILE, SIGN_FILE, CACHE };
