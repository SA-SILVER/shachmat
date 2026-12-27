/* Automatic backup, shared by all the apps on this address (same file in every app).
   Two copies, both made without being asked:
   1. GitHub: the data is packed and locked (AES-256-GCM) inside the device, and only the locked
      file goes to the owner's PRIVATE data repository. The connection (access key + lock key) is
      set up once, in the attendance app, and is read from this browser's storage. Each device keeps
      seven files, one per weekday, so a damaged day never replaces the good ones.
   2. A file on the device. Once the user has picked a fixed file, that one file is rewritten on every
      opening and after every change. Until then (or where the browser can't do that): a new file in the
      downloads, at most one a day, only if something changed.
   An empty app never writes a backup. Nothing readable ever leaves the device. */
(() => {
'use strict';
const CFG = 'attendanceSync_v1', API = 'https://api.github.com';
const FIVE_MIN = 3e5, DAY = 864e5;
let o = null, st = {}, timer = 0, busy = false, err = null, started = false;
const enc = new TextEncoder(), dec = new TextDecoder();
const read = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const cfg = () => { const c = read(CFG); return c && c.owner && c.repo && c.token && c.key && c.salt ? c : null; };
const keep = () => { try { localStorage.setItem('vault-' + o.app, JSON.stringify(st)); } catch {} if (o.onState) o.onState(); };
const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const un64 = s => Uint8Array.from(atob(String(s).replace(/\s/g, '')), c => c.charCodeAt(0));
const pipe = async (u, t) => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(t)).arrayBuffer());
const sigOf = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return s.length + ':' + h; };
const fail = code => Object.assign(new Error(code), {code});
const two = n => String(n).padStart(2, '0');
const when = t => { const d = new Date(t); return (d.toDateString() === new Date().toDateString() ? 'היום' : `${two(d.getDate())}/${two(d.getMonth() + 1)}`) + ` ${two(d.getHours())}:${two(d.getMinutes())}`; };

/* ---- locking ---- */
const aes = raw => crypto.subtle.importKey('raw', un64(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function lock(text) {
  const c = cfg(), iv = crypto.getRandomValues(new Uint8Array(12)), packed = await pipe(enc.encode(text), new CompressionStream('gzip'));
  const data = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv}, await aes(c.key), packed));
  return JSON.stringify({app: 'locked-backup', v: 1, of: o.app, t: new Date().toISOString(), salt: c.salt, iv: b64(iv), data: b64(data)});
}
const isLocked = f => !!f && f.app === 'locked-backup' && f.of === o.app && typeof f.salt === 'string' && typeof f.iv === 'string' && typeof f.data === 'string';
/* Opens a locked file: with this device's key, or with the lock password on a device that isn't connected. */
async function unlock(f, password) {
  let raw = null; const c = cfg();
  if (password) {
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    raw = b64(new Uint8Array(await crypto.subtle.deriveBits({name: 'PBKDF2', salt: un64(f.salt), iterations: 600000, hash: 'SHA-256'}, base, 256)));
  } else if (c && c.salt === f.salt) raw = c.key;
  if (!raw) throw fail('password');
  let packed; try { packed = await crypto.subtle.decrypt({name: 'AES-GCM', iv: un64(f.iv)}, await aes(raw), un64(f.data)); } catch { throw fail('password'); }
  return JSON.parse(dec.decode(await pipe(new Uint8Array(packed), new DecompressionStream('gzip'))));
}

/* ---- GitHub ---- */
async function gh(path, init = {}) {
  const c = cfg(); if (!c) throw fail('off');
  let r; try {
    r = await fetch(`${API}/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}/contents/${path}`, {...init, cache: 'no-store',
      headers: {Authorization: 'Bearer ' + c.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(init.headers || {})}});
  } catch { throw fail('net'); }
  if (r.status === 401) throw fail('auth');
  if (r.status === 403) throw fail('forbidden');
  return r;
}
async function folder() {
  const r = await gh('backups/' + o.app);
  if (r.status === 404) return [];
  if (!r.ok) throw fail('net');
  const j = await r.json(); return Array.isArray(j) ? j.filter(x => /^[a-z0-9]+-[0-6]\.json$/.test(x.name)) : [];
}
async function upload(force) {
  if (!o || busy || !cfg()) return;
  const obj = o.get(); if (!obj) return;                       // empty: never written
  const text = JSON.stringify(obj), sig = sigOf(o.sig ? o.sig() : text);
  if (sig === st.ghSig && !err) return;
  if (navigator.onLine === false) { err = 'net'; keep(); return; }
  if (!force && st.ghAt && Date.now() - st.ghAt < FIVE_MIN) { later(FIVE_MIN - (Date.now() - st.ghAt)); return; }
  busy = true; keep();
  try {
    const name = `${st.dev}-${new Date().getDay()}.json`, content = b64(enc.encode(await lock(text)));
    let done = false;
    for (let i = 0; i < 4 && !done; i++) {
      const old = (await folder()).find(x => x.name === name);
      const r = await gh(`backups/${o.app}/${name}`, {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({message: 'גיבוי', content, ...(old ? {sha: old.sha} : {})})});
      if (r.status === 404) throw fail('forbidden');
      if (r.ok) done = true; else if (r.status !== 409 && r.status !== 422) throw fail('net');
    }
    if (!done) throw fail('net');
    st.ghSig = sig; st.ghAt = Date.now(); err = null;
  } catch (e) { err = e.code || 'net'; }
  busy = false; keep();
}
function later(ms) { clearTimeout(timer); timer = setTimeout(upload, ms); }
/* All the locked copies, newest first. */
async function list() {
  const out = [];
  for (const x of await folder()) {
    const r = await gh(`backups/${o.app}/${x.name}`, {headers: {Accept: 'application/vnd.github.raw+json'}});
    if (!r.ok) continue;
    let f; try { f = JSON.parse(await r.text()); } catch { continue; }
    if (isLocked(f)) out.push({t: f.t, mine: x.name.startsWith(st.dev + '-'), label: `${when(f.t)} · ${x.name.startsWith(st.dev + '-') ? 'מהמכשיר הזה' : 'מכשיר אחר או לפני המחיקה'}`, file: f});
  }
  return out.sort((a, b) => b.t.localeCompare(a.t));
}

/* ---- the file in the downloads folder ---- */
async function toFile() {
  if (fixed) return toFixed(false);
  const obj = o.get(); if (!obj || (o.lockedFile && !cfg())) return;
  const text = JSON.stringify(obj), sig = sigOf(o.sig ? o.sig() : text);
  if (sig === st.fileSig || (st.fileAt && new Date(st.fileAt).toDateString() === new Date().toDateString())) return;
  await download(text, obj); st.fileSig = sig; st.fileAt = Date.now(); keep();
}
async function download(text, obj) {
  const body = o.lockedFile ? await lock(text) : JSON.stringify(o.wrap ? o.wrap(obj) : obj), d = new Date(), a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], {type: 'application/json'}));
  a.download = `גיבוי ${o.name} ${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()} ${two(d.getHours())}.${two(d.getMinutes())}.json`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ---- one fixed file, rewritten every time ----
   A download can never replace an older file, so the user picks a file once and the browser remembers it.
   Before writing, the file is read: if it holds more than the app does now, it is left alone. */
const CAN_PICK = 'showSaveFilePicker' in window;
let fixed = null, fBusy = false, fAgain = false, fDone = false, fAsked = false, fNote = '', fTimer = 0;
const NOTES = {denied: 'לא ניתן אישור, ולכן הקובץ לא עודכן', wait: 'הקובץ יתעדכן אחרי אישור בדפדפן', more: 'הקובץ לא נדרס, כי יש בו יותר מידע מאשר באפליקציה. אם משהו נמחק בטעות, משחזרים ממנו',
  other: 'הקובץ לא נדרס, כי הוא נעול בסיסמה אחרת', gone: 'הקובץ נמחק או הועבר. צריך לבחור שוב', failed: 'עדכון הקובץ נכשל. צריך לבחור שוב'};
const handles = (mode, run) => new Promise((res, rej) => {
  const q = indexedDB.open('vault-files', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('h'); q.onerror = () => rej(q.error);
  q.onsuccess = () => { const t = q.result.transaction('h', mode), r = run(t.objectStore('h'));
    t.oncomplete = () => { q.result.close(); res(r.result); }; t.onerror = () => { q.result.close(); rej(t.error); }; };
});
const plain = obj => o.wrap ? o.wrap(obj) : obj;
async function toFixed(force) {
  if (!fixed || !o) return false;
  if (fBusy) { fAgain = true; return false; }
  const obj = o.get(); if (!obj || (o.lockedFile && !cfg())) return false;      // empty: never written
  const text = JSON.stringify(obj), sig = sigOf(o.sig ? o.sig() : text);
  if (!force && fDone && sig === st.fileSig) return true;
  fBusy = true; let ok = false;
  try {
    if (await fixed.queryPermission({mode: 'readwrite'}) !== 'granted') {
      // asked only right after a tap, once per opening. A child is never asked: until a parent allows it
      // from the backup screen, a separate file is saved at most once a week, so a local copy still exists
      if (!force && o.quiet) {
        fNote = 'wait';
        if (sig !== st.fileSig && sig !== st.dlSig && Date.now() - Math.max(st.dlAt || 0, st.fileAt || 0) > 7 * DAY && (!navigator.userActivation || navigator.userActivation.isActive)) { await download(text, obj); st.dlSig = sig; st.dlAt = Date.now(); }
        return false;
      }
      if (!force && (fAsked || (navigator.userActivation && !navigator.userActivation.isActive))) return false;
      fAsked = true;
      if (await fixed.requestPermission({mode: 'readwrite'}) !== 'granted') { fNote = 'denied'; return false; }
    }
    const was = await (await fixed.getFile()).text();
    if (!force && was) {
      let old = null; try { old = JSON.parse(was); } catch { /* not a backup: nothing to protect */ }
      if (isLocked(old)) { try { old = await unlock(old); } catch { fNote = 'other'; return false; } }
      let a = 0; try { a = old && o.measure ? o.measure(old) || 0 : 0; } catch { a = 0; }
      if (a && o.measure(plain(obj)) < a * (o.shrink || 1)) { fNote = 'more'; return false; }
    }
    const w = await fixed.createWritable();
    await w.write(o.lockedFile ? await lock(text) : JSON.stringify(plain(obj))); await w.close();
    st.fileSig = sig; st.fileAt = Date.now(); fDone = true; fNote = ''; ok = true;
  } catch (e) { fNote = e && e.name === 'NotFoundError' ? 'gone' : 'failed'; }
  finally { fBusy = false; keep(); if (fAgain) { fAgain = false; soon(); } }
  return ok;
}
const soon = (ms = 800) => { if (!fixed) return; clearTimeout(fTimer); fTimer = setTimeout(() => toFixed(false), ms); };
/* Returns a sentence for the screen, or '' when the user closed the window. */
async function pickFile() {
  if (!CAN_PICK) return 'הדפדפן הזה לא מאפשר לדרוס קובץ קיים';
  if (!o.get()) return 'אין עדיין נתונים לגבות. קודם משחזרים או מתחילים, ואז בוחרים קובץ';
  if (o.lockedFile && !cfg()) return 'קודם מחברים את הגיבוי לגיטהאב, כי הקובץ ננעל באותה סיסמה';
  let h; try { h = await showSaveFilePicker({id: 'gibui-' + o.app, suggestedName: `גיבוי אוטומטי ${o.name}.json`, startIn: 'downloads', types: [{description: 'גיבוי ' + o.name, accept: {'application/json': ['.json']}}]}); }
  catch (e) { return e && e.name === 'AbortError' ? '' : 'לא ניתן לשמור במקום הזה. כדאי לבחור תיקייה אחרת'; }
  fixed = h; fDone = fAsked = false; fNote = '';
  try { await handles('readwrite', s => s.put(h, o.app)); } catch { /* works until the app is closed */ }
  return await toFixed(true) ? 'מעכשיו הקובץ הזה מתעדכן לבד ✓' : (NOTES[fNote] || NOTES.failed);
}
/* The part of the backup screen that deals with the file; the buttons carry data-vf. */
function fileHtml(btn, note) {
  const p = t => `<p class="${note || ''}">${t}</p>`, b = (act, t) => `<button type="button" class="${btn}" data-vf="${act}">${t}</button>`;
  if (fixed) return p(`קובץ קבוע: <b>${String(fixed.name).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)}</b>. ${o.quiet ? 'מתעדכן לבד אם הדפדפן מרשה, או בלחיצה כאן' : 'מתעדכן בכל כניסה ואחרי כל שינוי'}, ודורס את הגרסה הקודמת.${fNote ? `<br><b>${NOTES[fNote]}.</b>` : ''}`)
    + (fNote === 'more' || fNote === 'other' ? b('force', 'לדרוס את הקובץ בכל זאת') : fNote === 'denied' || fNote === 'wait' ? b('now', 'עדכון הקובץ עכשיו') : '') + b('pick', 'החלפת הקובץ הקבוע');
  if (o.lockedFile && !cfg()) return '';
  if (CAN_PICK) return p('עד שבוחרים קובץ קבוע נשמר קובץ חדש פעם ביום. אחרי הבחירה מתעדכן תמיד אותו קובץ.') + b('pick', 'בחירת קובץ גיבוי קבוע');
  return p('הדפדפן הזה לא מאפשר לדרוס קובץ קיים, ולכן נשמר קובץ חדש פעם ביום.' + (navigator.brave ? ' ב-Brave מפעילים את זה פעם אחת: מעתיקים לשורת הכתובת <bdi style="overflow-wrap:anywhere">brave://flags/#file-system-access-api</bdi>, בוחרים Enabled ומפעילים את הדפדפן מחדש.' : ''));
}
async function fileClick(act) {
  const msg = act === 'pick' ? await pickFile() : await toFixed(true) ? 'הקובץ עודכן ✓' : (NOTES[fNote] || NOTES.failed);
  if (msg && o.say) o.say(msg);
  if (o.redraw) o.redraw();
}

const WHY = {net: 'אין חיבור, יגובה כשיחזור', auth: 'מפתח הגישה פג או לא תקין. מחברים מחדש באפליקציית הנוכחות', forbidden: 'למפתח הגישה אין הרשאה למאגר הנתונים'};
window.Vault = {
  /* opts: app (short id), name (Hebrew), get() -> the data or null when empty, sig() -> text that changes only with the data,
     lockedFile (true: the downloaded file is locked too), wrap(data) -> an unlocked file's content, onState(),
     measure(file content) -> how much is in it (a fixed file holding more is not overwritten; shrink: the part that may go, 0-1),
     quiet (never ask for permission outside the backup screen), say(text), redraw() */
  init(opts) {
    o = opts; st = read('vault-' + o.app) || {}; if (!/^[a-z0-9]{6,}$/.test(st.dev || '')) st.dev = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => (b % 36).toString(36)).join('');
    keep(); if (started) return; started = true;
    later(1500);
    if (CAN_PICK) handles('readonly', s => s.get(o.app)).then(h => { if (h) { fixed = h; soon(); keep(); } }).catch(() => {});
    document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-vf]'); if (b) fileClick(b.dataset.vf).catch(() => {}); });
    document.addEventListener('click', () => setTimeout(() => toFile().catch(() => {}), 1200), {capture: true});
    document.addEventListener('visibilitychange', () => { if (document.hidden) upload(true); else { later(1500); fDone = fAsked = false; if (fNote === 'denied') fNote = ''; soon(); } });
    addEventListener('online', () => later(500));
  },
  changed() { if (started) { later(20000); soon(2500); } },
  fileHtml,
  connected: () => !!cfg(), now: () => upload(true), list, unlock, isLocked,
  /* what to show: cls ok / mid / bad, and one plain sentence */
  state() {
    const file = fixed ? (fNote ? 'קובץ במכשיר: ' + NOTES[fNote] : st.fileAt ? `קובץ קבוע: ${when(st.fileAt)}` : 'הקובץ הקבוע עוד לא עודכן') : st.fileAt ? `קובץ אחרון בהורדות: ${when(st.fileAt)}` : 'עדיין אין קובץ בהורדות';
    if (!cfg()) return {cls: 'bad', gh: 'הגיבוי לגיטהאב לא מחובר. מחברים פעם אחת באפליקציית הנוכחות, וזה פועל בכל האפליקציות', file};
    if (busy) return {cls: 'mid', gh: 'מגבה לגיטהאב...', file};
    if (err && err !== 'net') return {cls: 'bad', gh: 'הגיבוי לגיטהאב נעצר: ' + (WHY[err] || WHY.net), file};
    if (st.ghAt && Date.now() - st.ghAt > 14 * DAY && err) return {cls: 'bad', gh: `לא גובה לגיטהאב מאז ${when(st.ghAt)}`, file};
    if (err) return {cls: 'mid', gh: WHY.net + (st.ghAt ? ` · אחרון: ${when(st.ghAt)}` : ''), file};
    return st.ghAt ? {cls: fixed && fNote && fNote !== 'wait' ? 'mid' : 'ok', gh: `גובה לגיטהאב: ${when(st.ghAt)}`, file} : {cls: 'mid', gh: 'עדיין לא גובה לגיטהאב', file};
  },
};
})();
