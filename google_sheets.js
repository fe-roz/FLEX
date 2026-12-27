// The Leads spreadsheet: Google sign-in, and reading a project's Google Sheet (read only).
//
// Who signs in: each person, once per computer, in their own browser. FLEX asks Google for one permission,
// drive.file: only the files the person picks on Google's own page. It cannot see the rest of their Drive.
// (Sending changes back is a later step: nothing in this file writes to Google Drive.)
//
//   user_files/google_app.json      the Google app FLEX signs in with (client id + secret of a "Desktop app" client, made
//                                   once by the project's owner and handed to friends; help.html#leadsheet)
//   user_files/google_signin.json   this person's sign-in (refresh token). Neither is sent to the browser, logged,
//                                   put in a project folder or in git.
//   user_files/sheets/<id>.json     the leads as last read, shown when Google can't be reached
//
// API, only from the computer FLEX runs on (/api/google/<rest>):
//   GET  status                → { app, signedIn }
//   POST app       {text}      the client file's contents; {remove: true} forgets the app and the sign-in
//   POST start     {sheet?}    → { url, state }: Google's page, with that one spreadsheet offered, or all of them
//   GET  picked?state=         → { state: 'waiting' | 'done' | 'failed', sheet?: { id }, error? }
//   POST signout               → { app, signedIn }: forgotten here and at Google
//   GET  leads?sheet=&fresh=   → { sheet, title, tab, gid, at, leads, … (flexlib readLeadSheet) } and, when it is an older
//                                copy, { old: true, error, code }. code: 'signin' | 'access' | 'app' | 'sheet' | 'offline'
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
function request(method, address, { form, token } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(address), text = form ? new URLSearchParams(form).toString() : '';
    const headers = { Accept: 'application/json', 'User-Agent': 'FLEX' };
    if (form) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; headers['Content-Length'] = Buffer.byteLength(text); }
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
  forget(SIGN_FILE); access = null; last.clear();
  if (s && s.refresh) await request('POST', REVOKE, { form: { token: s.refresh } }).catch(() => {});       // forgotten here either way
}

// ── Reading ──────────────────────────────────────────────────────────────────
async function get(address) {
  let r = await request('GET', address, { token: await token() });
  if (r.status === 401) r = await request('GET', address, { token: await token(true) });
  if (r.status === 200) return r.o;
  const e = r.o.error || {}, why = JSON.stringify(e.details || '') + (e.message || '');
  if (r.status === 401) throw bad('The Google sign-in has ended. Sign in again', 'signin');
  if (r.status === 429 || r.status >= 500) throw bad('Google can’t answer right now', 'offline');
  if (/SERVICE_DISABLED|has not been used in project|accessNotConfigured/.test(why)) throw bad('The Google Sheets API is not turned on for FLEX’s Google app', 'app');
  if (r.status === 400 && /not supported for this document|Office file/i.test(why)) throw bad('That is an Excel file. In Google Sheets, use File › Save as Google Sheets and pick the new one', 'sheet');
  if (r.status === 403 || r.status === 404) throw bad('FLEX can’t open the spreadsheet with this Google account. Pick it again', 'access');
  throw bad('Google said ' + r.status + (e.message ? ': ' + e.message : ''), 'sheet');
}
async function readSheet(id) {
  const o = await get(`${SHEETS}/${id}?fields=${encodeURIComponent('properties.title,sheets.properties(sheetId,title,hidden,sheetType)')}`);
  const tabs = (o.sheets || []).map(s => s.properties || {}).filter(s => !s.hidden && (!s.sheetType || s.sheetType === 'GRID'));
  const rank = s => (/^\s*leads\s*$/i.test(s.title) ? 0 : /lead/i.test(s.title) ? 1 : 2);
  tabs.sort((a, b) => rank(a) - rank(b));
  for (const t of tabs.slice(0, 5)) {
    const v = await get(`${SHEETS}/${id}/values/${encodeURIComponent(`'${String(t.title).replace(/'/g, "''")}'`)}`);
    const L = FL.readLeadSheet(v.values || []);
    if (L) return Object.assign({ sheet: id, title: (o.properties || {}).title || 'Spreadsheet', tab: t.title, gid: t.sheetId, at: new Date().toISOString() }, L);
  }
  throw bad('No list of leads in that spreadsheet. FLEX looks for a line of headings with Cave, Station and Status', 'sheet');
}
const running = new Map(), last = new Map();
async function leads(id, fresh) {
  const file = path.join(CACHE, id + '.json'), was = last.get(id);
  if (!fresh && was && Date.now() - was.t < REUSE_MS) return was.o;
  if (running.has(id)) return running.get(id);
  const go = (async () => {
    let o;
    try { o = await readSheet(id); writeJson(file, o); }
    catch (e) {
      if (!e.code || !/^(signin|access|app|sheet|offline)$/.test(e.code)) throw e;
      o = Object.assign({ sheet: id, leads: [] }, readJson(file), { old: true, error: e.message, code: e.code });
    }
    last.set(id, { t: Date.now(), o });
    return o;
  })();
  running.set(id, go);
  try { return await go; } finally { running.delete(id); }
}

// ── /api/google/<rest> ───────────────────────────────────────────────────────
const LOCAL = /^(127\.|::1$|::ffff:127\.)/, LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
/** Only this computer, and only FLEX's own page: not another website open in the browser. */
function own(req) {
  const h = req.headers || {}, o = h.origin;
  if (!LOCAL.test(String((req.socket && req.socket.remoteAddress) || '')) || !LOCAL_HOST.test(h.host || '')) return false;
  if (h['sec-fetch-site'] && h['sec-fetch-site'] !== 'same-origin') return false;
  return !o || o === 'http://' + h.host;
}
function body(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', c => { s += c; if (s.length > 65536) { reject(bad('too long')); req.destroy(); } });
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
      if (o.remove) { await signOut(); forget(APP_FILE); } else { setApp(String(o.text || '')); last.clear(); }
      return json(status());
    }
    if (at === 'POST start') { const o = await body(req); if (o.sheet && !ID_RE.test(o.sheet)) throw bad('not a spreadsheet id'); return json(await start(o.sheet || null)); }
    if (at === 'GET picked') { const p = picks.get(q.state); return json(p ? { state: p.state, sheet: p.sheet, error: p.error } : { state: 'failed', error: 'Start again' }); }
    if (at === 'POST signout') { await signOut(); return json(status()); }
    if (at === 'GET leads') { if (!ID_RE.test(q.sheet || '')) throw bad('not a spreadsheet id'); return json(await leads(q.sheet, q.fresh === '1')); }
    return json({ error: 'not found' }, 404);
  } catch (e) { return json({ error: e.message, code: e.code }, 400); }
}

module.exports = { handle, leads, start, setApp, status, signOut, APP_FILE, SIGN_FILE, CACHE };
