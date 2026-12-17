/* Projektliste – Ideen & Aufgaben pro Projekt, synchron über ein privates GitHub-Repo.
 * Daten: eine JSON-Datei (Standard: liste.json) im Daten-Repo. Claude liest und schreibt dieselbe Datei.
 * Konflikte: jedes Projekt/Abschnitt/Eintrag hat "updated"; beim Speichern wird mit dem Stand auf GitHub
 * zusammengeführt (neuere Änderung gewinnt pro Eintrag), Löschen = Markierung "deleted". */
'use strict';

const VERSION = '1.7.0';
const IN_APP = !!window.Capacitor?.isNativePlatform?.();             // läuft in der Android-App (APK)
const ANDROID_BROWSER = !IN_APP && /Android/i.test(navigator.userAgent);
let APK_VERSION = '';                                               // Version der installierten Android-App
window.Capacitor?.Plugins?.App?.getInfo?.().then((i) => { APK_VERSION = i.version || ''; if (!heimnetzFaehig()) render(); }).catch(() => {});
// Ab APK 1.3.0 laufen Anfragen nativ (CapacitorHttp) – nur so erreicht die App http:// im Heimnetz
const heimnetzFaehig = () => !IN_APP || !APK_VERSION || vergleiche(APK_VERSION, '1.3.0') >= 0;
const APP_HOME = 'https://fabianhxxx-alt.github.io/projektliste/';           // Hauptadresse der App
const AUF_HAUPTADRESSE = IN_APP || location.href.startsWith(APP_HOME) || /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const APK_URL = 'https://github.com/fabianhxxx-alt/projektliste/releases/latest';
const SCHEMA = 1;
const STATUS = {
  offen: 'Offen',
  plan: 'Plan wartet auf OK',
  freigegeben: 'Freigegeben',
  in_arbeit: 'In Arbeit',
  frage: 'Frage an dich',
  erledigt: 'Erledigt',
};
const PRIO = { hoch: 'Hoch', mittel: 'Mittel', niedrig: 'Niedrig' };
const PRIO_RANG = { hoch: 0, mittel: 1, niedrig: 2 };
const MODUS = {
  selbststaendig: ['Selbstständig', 'Claude setzt Punkte direkt um und hakt sie ab.'],
  plan: ['Erst Plan', 'Claude schreibt zuerst einen Plan rein und wartet auf deine Freigabe.'],
};
const FARBEN = ['#4f46e5', '#16a34a', '#d97706', '#dc2626', '#0891b2', '#db2777', '#7c3aed', '#64748b'];
const TOMBSTONE_TAGE = 30;

/* ---------------------------------------------------------------- Hilfen */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const jetzt = () => new Date().toISOString();
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lebend = (arr) => (arr || []).filter((x) => !x.deleted);
const nachPos = (a, b) => (a.pos ?? 0) - (b.pos ?? 0) || String(a.created).localeCompare(String(b.created));
const icon = {
  chev: '<svg class="chev" viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>',
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  mehr: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>',
};

function datum(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const heute = new Date();
  const zeit = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === heute.toDateString()) return 'heute ' + zeit;
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' }) + ' ' + zeit;
}

function toast(text, rueckgaengig) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.toggle('mit-knopf', !!rueckgaengig);
  if (rueckgaengig) {
    const b = document.createElement('button');
    b.textContent = 'Rückgängig';
    b.onclick = () => { t.classList.remove('show'); rueckgaengig(); };
    t.append(b);
  }
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), rueckgaengig ? 5000 : 2600);
}

/* ---------------------------------------------------------------- Zustand */
const S = {
  doc: null,
  sha: null,
  cfg: JSON.parse(localStorage.getItem('pl_cfg') || '{}'),
  zeigeErledigt: false,
  zeigeArchiv: false,
};

function leeresDoc() {
  const t = jetzt();
  return {
    schema: SCHEMA,
    created: t,
    updated: t,
    settings: { sharing: { enabled: false, members: [] }, admin: '' },
    inbox: [],
    projects: [],
  };
}

function ladeLokal() {
  try {
    S.doc = JSON.parse(localStorage.getItem('pl_doc'));
  } catch { S.doc = null; }
  if (!S.doc || typeof S.doc !== 'object') S.doc = leeresDoc();
  S.doc.inbox ||= [];
  S.doc.projects ||= [];
  S.doc.settings ||= { sharing: { enabled: false, members: [] }, admin: '' };
  S.sha = localStorage.getItem('pl_sha');
}

function speichereLokal() {
  localStorage.setItem('pl_doc', JSON.stringify(S.doc));
  if (S.sha) localStorage.setItem('pl_sha', S.sha);
  widgetPlanen();
}

/* ---------------------------------------------------------------- Handy-Widget (Android-Startbildschirm) */
const widgetPlugin = () => window.Capacitor?.Plugins?.ListeWidget;
let widgetTimer = null;
function widgetPlanen() {
  if (!IN_APP || !widgetPlugin()) return;
  clearTimeout(widgetTimer);
  widgetTimer = setTimeout(widgetSenden, 400);
}
function widgetDaten() {
  const RANG = { frage: 0, plan: 1, in_arbeit: 2 }, PRIO = { hoch: 0, mittel: 1, niedrig: 2 };
  let offen = 0, fragen = 0, plaene = 0, inbox = 0;
  const punkte = [];
  for (const p of lebend(S.doc.projects)) {
    if (p.archived) continue;
    for (const sec of lebend(p.sections)) for (const it of lebend(sec.items)) {
      if (it.status === 'erledigt') continue;
      offen++;
      if (it.status === 'frage') fragen++;
      if (it.status === 'plan') plaene++;
      punkte.push({ t: it.title, s: it.status, p: it.priority, proj: p.name });
    }
  }
  for (const it of lebend(S.doc.inbox)) if (it.status !== 'erledigt') { inbox++; punkte.push({ t: it.title, s: it.status, p: it.priority, proj: 'Ideen' }); }
  punkte.sort((a, b) => (RANG[a.s] ?? 3) - (RANG[b.s] ?? 3) || (PRIO[a.p] ?? 1) - (PRIO[b.p] ?? 1));
  return { offen, fragen, plaene, inbox, punkte: punkte.slice(0, 6), zeit: Date.now() };
}
function widgetSenden() {
  const w = widgetPlugin();
  if (!w) return;
  const daten = { daten: JSON.stringify(widgetDaten()) };
  if (istServer() && serverUrl() && S.cfg.schluessel) { daten.server = serverUrl(); daten.schluessel = S.cfg.schluessel; }
  w.speichern(daten).catch(() => {});
}
// Tippen auf „+“ oder „Fragen“ im Widget öffnet die App mit dieser Aktion
function widgetAktion() {
  widgetPlugin()?.aktion?.().then((r) => {
    if (r?.aktion === 'neu') eintragBlatt(null, null);
    if (r?.aktion === 'fragen') location.hash = '#/fragen';
    if (r?.aktion === 'update') pruefeUpdate(true);
  }).catch(() => {});
}

/** Nach jeder Änderung aufrufen. */
function aendern(ent) {
  if (ent) ent.updated = jetzt();
  S.aenderungen = (S.aenderungen || 0) + 1;
  localStorage.setItem('pl_ungesendet', '1');
  speichereLokal();
  render();
  planeSync(250);
}

const autor = () => S.cfg.name || S.cfg.login || 'Ich';
/** Von welchem Gerät kommt ein Eintrag? (für „woher kommt das“) */
const geraet = () => window.Capacitor?.isNativePlatform?.() ? 'Handy'
  : /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 'Handy (Browser)' : 'PC';
const herkunft = (wer, von, wann) => [wer, von, wann && datum(wann)].filter(Boolean).map(esc).join(' · ');

function neuerEintrag(titel, extra = {}) {
  const t = jetzt();
  return {
    id: uid(), title: titel, description: '', notes: '', status: 'offen', priority: 'mittel',
    created: t, updated: t, createdBy: autor(), createdFrom: geraet(), log: [], question: '', answer: '', ...extra,
  };
}

function projekt(id) { return S.doc.projects.find((p) => p.id === id); }
function findeEintrag(id) {
  for (const it of S.doc.inbox) if (it.id === id) return { item: it, project: null, section: null };
  for (const p of S.doc.projects) for (const s of p.sections || []) for (const it of s.items || [])
    if (it.id === id) return { item: it, project: p, section: s };
  return null;
}
function alleEintraege() {
  const out = [];
  for (const p of lebend(S.doc.projects)) for (const s of lebend(p.sections)) for (const it of lebend(s.items))
    out.push({ item: it, project: p, section: s });
  return out;
}

/* ---------------------------------------------------------------- Zusammenführen */
const KINDER = ['projects', 'sections', 'items', 'inbox', 'log'];

function mergeEnt(a, b) {
  if (!a) return b;
  if (!b) return a;
  const [neu] = String(b.updated || '') > String(a.updated || '') ? [b, a] : [a, b];
  const r = { ...neu };
  for (const k of KINDER) if (a[k] || b[k]) r[k] = mergeListe(a[k], b[k]);
  return r;
}

function mergeListe(a = [], b = []) {
  const map = new Map();
  const reihenfolge = [];
  for (const x of a) { map.set(x.id, x); reihenfolge.push(x.id); }
  for (const y of b) {
    if (map.has(y.id)) map.set(y.id, mergeEnt(map.get(y.id), y));
    else { map.set(y.id, y); reihenfolge.push(y.id); }
  }
  return reihenfolge.map((id) => map.get(id));
}

function aufraeumen(doc) {
  const grenze = new Date(Date.now() - TOMBSTONE_TAGE * 864e5).toISOString();
  const weg = (arr) => (arr || []).filter((x) => !(x.deleted && String(x.updated) < grenze));
  doc.inbox = weg(doc.inbox);
  doc.projects = weg(doc.projects);
  for (const p of doc.projects) {
    p.sections = weg(p.sections);
    for (const s of p.sections) s.items = weg(s.items);
  }
  return doc;
}

/* ---------------------------------------------------------------- GitHub */
const istServer = () => (S.cfg.art || (S.cfg.token ? 'github' : 'server')) === 'server';
const normUrl = (u, schema = 'https://') => {
  u = (u || '').trim().replace(/\/+$/, '');
  if (u && !/^https?:\/\//.test(u)) u = schema + u;
  return u;
};
const serverUrl = () => normUrl(S.cfg.server);
const heimUrl = () => normUrl(S.cfg.heimnetz, 'http://');
// Reihenfolge: zuletzt funktionierende Adresse zuerst, sonst Heimnetz vor Tailscale
function serverKandidaten() {
  const liste = [heimUrl(), serverUrl()].filter(Boolean);
  const letzte = localStorage.getItem('pl_server_aktiv');
  if (letzte && liste.includes(letzte)) liste.sort((a, b) => (b === letzte) - (a === letzte));
  return [...new Set(liste)];
}
function mitTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error('Zeitüberschreitung')), ms))]);
}
const cfgOk = () => istServer() ? !!((serverUrl() || heimUrl()) && S.cfg.schluessel) : !!(S.cfg.owner && S.cfg.repo && S.cfg.token);
const pfad = () => (S.cfg.path || 'liste.json').replace(/^\/+/, '');

function ghHeaders() {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: 'Bearer ' + S.cfg.token,
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function b64decode(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

async function ghFehler(res) {
  let msg = res.status + '';
  try { msg += ' ' + (await res.json()).message; } catch { /* egal */ }
  if (res.status === 401) msg = 'Token ungültig oder abgelaufen (401)';
  if (res.status === 403) msg = 'Keine Berechtigung – Token braucht „Contents: Read and write“ (403)';
  if (res.status === 404) msg = 'Repo nicht gefunden oder kein Zugriff (404)';
  return new Error(msg);
}

/** Die Android-App (Capacitor) schickt keine eigenen Header mit – dort geht der Schlüssel in die (HTTPS-)Adresse. */
function schluesselQuery() {
  return window.Capacitor?.isNativePlatform?.() ? '?k=' + encodeURIComponent(S.cfg.schluessel || '') : '';
}
function serverHeaders() {
  // X-Schluessel zusätzlich: die Android-App (Capacitor) lässt den Authorization-Header weg
  return { Authorization: 'Bearer ' + S.cfg.schluessel, 'X-Schluessel': S.cfg.schluessel, 'Content-Type': 'application/json' };
}
async function serverFehler(res) {
  if (res.status === 401) {
    const n = (S.cfg.schluessel || '').length;
    return new Error(`Schlüssel falsch (401) – eingegeben: ${n} Zeichen${n !== 43 ? ', richtig wären 43. Beim Kopieren fehlt oft ein Stück vor oder nach einem „-“ oder „_“ – am besten alles markieren.' : '. Ein Zeichen stimmt nicht – bitte neu einfügen.'}`);
  }
  let msg = 'Server: ' + res.status;
  try { msg += ' ' + (await res.json()).fehler; } catch { /* egal */ }
  return new Error(msg);
}

let serverBasis = '';   // Adresse, über die der laufende Sync den Server erreicht hat
async function holeRemote() {
  if (istServer()) {
    const kandidaten = serverKandidaten();
    let netzFehler = null;
    for (const basis of kandidaten) {
      let res;
      try {
        // Heimnetz schnell aufgeben (unterwegs nicht erreichbar), Tailscale darf länger brauchen
        res = await mitTimeout(fetch(basis + '/api/liste' + schluesselQuery(), { headers: serverHeaders(), cache: 'no-store' }), basis === heimUrl() && kandidaten.length > 1 ? 3000 : 15000);
      } catch (e) { netzFehler = e; continue; }
      if (!res.ok) throw await serverFehler(res);
      const j = await res.json();
      serverBasis = basis;
      localStorage.setItem('pl_server_aktiv', basis);
      S.verbindung = basis === heimUrl() ? 'Heimnetz' : 'Server-Adresse';
      return { sha: j.version, doc: j.doc };
    }
    const e = new Error('Server nicht erreichbar' + (kandidaten.length > 1 ? ' (weder Server-Adresse noch Heimnetz)' : '') + (netzFehler ? ' – ' + netzFehler.message : ''));
    e.netz = true;
    throw e;
  }
  const url = `https://api.github.com/repos/${S.cfg.owner}/${S.cfg.repo}/contents/${pfad()}?t=${Date.now()}`;
  const res = await fetch(url, { headers: ghHeaders(), cache: 'no-store' });
  if (res.status === 404) {
    // Datei fehlt – aber existiert das Repo?
    const r2 = await fetch(`https://api.github.com/repos/${S.cfg.owner}/${S.cfg.repo}`, { headers: ghHeaders(), cache: 'no-store' });
    if (!r2.ok) throw await ghFehler(r2);
    return null;
  }
  if (!res.ok) throw await ghFehler(res);
  const j = await res.json();
  return { sha: j.sha, doc: JSON.parse(b64decode(j.content)) };
}

async function schreibeRemote(doc, sha) {
  if (istServer()) {
    const res = await mitTimeout(fetch((serverBasis || serverUrl()) + '/api/liste' + schluesselQuery(), { method: 'PUT', headers: serverHeaders(), body: JSON.stringify({ doc, version: sha }) }), 15000);
    if (res.status === 409) return { konflikt: true };
    if (!res.ok) throw await serverFehler(res);
    return { sha: (await res.json()).version };
  }
  const url = `https://api.github.com/repos/${S.cfg.owner}/${S.cfg.repo}/contents/${pfad()}`;
  const body = {
    message: `Projektliste: Änderung von ${autor()} (App)`,
    content: b64encode(JSON.stringify(doc, null, 2) + '\n'),
  };
  if (sha) body.sha = sha;
  const res = await fetch(url, { method: 'PUT', headers: { ...ghHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (res.status === 409 || res.status === 422) return { konflikt: true };
  if (!res.ok) throw await ghFehler(res);
  const j = await res.json();
  return { sha: j.content.sha };
}

let syncLaeuft = false, nochmal = false, syncTimer = null;

function planeSync(ms = 0) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sync, ms);
}

function syncAnzeige(art, text) {
  const el = $('#sync-state');
  el.className = 'sync ' + art;
  el.textContent = text;
  el.title = text;
}

/**
 * Live-Kanal (nur eigener Server): eine Anfrage wartet beim Server, bis sich die Liste ändert.
 * So erscheinen Änderungen von Handy, PC oder Claude in 1–2 Sekunden – ohne ständiges Nachfragen.
 */
let liveLaeuft = false;
async function liveStarten() {
  if (liveLaeuft || document.hidden || !istServer() || !cfgOk()) return;
  liveLaeuft = true;
  let pause = 0;
  try {
    while (!document.hidden && istServer() && cfgOk()) {
      if (pause) await new Promise((r) => setTimeout(r, pause));
      if (document.hidden) break;
      try {
        const q = schluesselQuery();
        const url = (serverBasis || serverUrl() || heimUrl()) + '/api/warte' + (q ? q + '&' : '?') + 'v=' + encodeURIComponent(S.sha || '');
        const res = await mitTimeout(fetch(url, { headers: serverHeaders(), cache: 'no-store' }), 40_000);
        if (res.status === 401 || res.status === 404) break;   // falscher Schlüssel / alter Server
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const j = await res.json();
        if (!S.live) { S.live = true; if ($('#sync-state').classList.contains('ok')) syncAnzeige('ok', 'live'); }
        pause = 0;
        if (j.geaendert && j.version !== S.sha) pause = (await syncJetzt()) ? 0 : 3000;
      } catch {
        S.live = false;
        pause = Math.min((pause || 1000) * 2, 30_000);
      }
    }
  } finally {
    liveLaeuft = false;
    S.live = false;
  }
}

/** Wartet einen laufenden Abgleich ab und gleicht dann selbst ab – Ergebnis: true = hat geklappt. */
async function syncJetzt() {
  while (syncLaeuft) await new Promise((r) => setTimeout(r, 100));
  return sync();
}

async function sync() {
  if (!cfgOk()) { syncAnzeige('', 'nur lokal'); return false; }
  const wartet = localStorage.getItem('pl_ungesendet') === '1';
  if (!navigator.onLine) { syncAnzeige('err', wartet ? 'offline · wird gesendet' : 'offline'); S.syncFehler = 'Kein Internet'; return false; }
  if (syncLaeuft) { nochmal = true; return null; }
  let ok = false, netz = false;
  syncLaeuft = true;
  syncAnzeige('busy', 'sync …');
  const stand = S.aenderungen || 0;
  try {
    for (let versuch = 0; versuch < 4; versuch++) {
      const remote = await holeRemote();
      const vorher = JSON.stringify(S.doc);
      const merged = aufraeumen(remote ? mergeEnt(S.doc, remote.doc) : S.doc);
      merged.schema = SCHEMA;
      const remoteText = remote ? JSON.stringify(remote.doc) : null;
      S.doc = merged;
      speichereLokal();
      if (JSON.stringify(merged) !== vorher) render();
      if (remote && JSON.stringify(merged) === remoteText) { S.sha = remote.sha; break; }
      const r = await schreibeRemote(merged, remote?.sha);
      if (r.konflikt) continue;
      S.sha = r.sha;
      break;
    }
    speichereLokal();
    if ((S.aenderungen || 0) === stand) localStorage.removeItem('pl_ungesendet');
    syncAnzeige('ok', S.live ? 'live' : 'synchron');
    S.letzterSync = Date.now();
    if (istServer()) liveStarten();
    S.syncFehler = '';
    ok = true;
  } catch (e) {
    console.error(e);
    netz = !!e.netz;
    const offen = localStorage.getItem('pl_ungesendet') === '1';
    syncAnzeige('err', e.netz ? (offen ? 'nicht erreichbar · wird gesendet' : 'nicht erreichbar') : 'Sync-Fehler');
    S.syncFehler = e.message;
  } finally {
    syncLaeuft = false;
    if (nochmal) { nochmal = false; planeSync(300); }
    // Ungesendetes nicht liegen lassen: bald erneut versuchen (z. B. sobald du wieder im WLAN bist)
    // (nur bei Netzproblemen – ein falscher Schlüssel wird durch Wiederholen nicht richtig)
    else if (netz && localStorage.getItem('pl_ungesendet') === '1' && !document.hidden) planeSync(15_000);
  }
  return ok;
}

/* ---------------------------------------------------------------- Spracheingabe */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
function micHtml(ziel) {
  return SR ? `<button type="button" class="mic" data-mic="${ziel}" aria-label="Diktieren">${icon.mic}</button>` : '';
}
function micBinden(root) {
  if (!SR) return;
  $$('[data-mic]', root).forEach((b) => b.addEventListener('click', (ev) => {
    ev.preventDefault();
    const feld = root.querySelector(b.dataset.mic);
    if (!feld) return;
    if (b._rec) { b._rec.stop(); return; }
    const rec = new SR();
    rec.lang = 'de-DE';
    rec.interimResults = false;
    rec.continuous = false;
    const anfang = feld.value;
    rec.onresult = (e) => {
      const txt = [...e.results].map((r) => r[0].transcript).join(' ');
      feld.value = (anfang ? anfang.trimEnd() + ' ' : '') + txt;
      feld.dispatchEvent(new Event('input'));
    };
    rec.onend = () => { b.classList.remove('rec'); b._rec = null; };
    rec.onerror = (e) => toast('Diktieren: ' + (e.error === 'not-allowed' ? 'Mikrofon nicht erlaubt' : e.error));
    b._rec = rec;
    b.classList.add('rec');
    rec.start();
  }));
}

/* ---------------------------------------------------------------- Formular-Blatt */
const sheet = $('#sheet');
function blatt(html, binden) {
  const form = $('#sheet-form');
  form.innerHTML = html;
  sheet.showModal();
  micBinden(form);
  $$('[data-close]', form).forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); sheet.close(); }));
  binden?.(form);
  const erstes = form.querySelector('input[autofocus], textarea[autofocus]');
  if (erstes) setTimeout(() => erstes.focus(), 50);
}
sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });

function segHtml(name, werte, aktiv) {
  return `<div class="seg" data-seg="${name}">${Object.entries(werte).map(([k, v]) =>
    `<button type="button" data-wert="${k}" class="${k === aktiv ? 'on' : ''}">${esc(Array.isArray(v) ? v[0] : v)}</button>`).join('')}</div>`;
}
function segBinden(root, cb) {
  $$('[data-seg]', root).forEach((seg) => $$('button', seg).forEach((b) => b.addEventListener('click', () => {
    $$('button', seg).forEach((x) => x.classList.toggle('on', x === b));
    cb?.(seg.dataset.seg, b.dataset.wert);
  })));
}
const segWert = (root, name) => root.querySelector(`[data-seg="${name}"] .on`)?.dataset.wert;

/* ---------------------------------------------------------------- Routing */
function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [a, b] = h.split('/');
  if (a === 'p' && b && projekt(b) && !projekt(b).deleted) return { v: 'projekt', id: b };
  if (a === 'inbox') return { v: 'inbox' };
  if (a === 'fragen') return { v: 'fragen' };
  if (a === 'wichtig') return { v: 'wichtig' };
  if (a === 'papierkorb') return { v: 'papierkorb' };
  if (a === 'einstellungen') return { v: 'einstellungen' };
  return { v: 'start' };
}
const geh = (h) => { location.hash = h; };
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

/* ---------------------------------------------------------------- Rendering */
function render() {
  const r = route();
  const view = $('#view');
  const fab = $('#fab');
  // Eingaben retten, damit ein Sync im Hintergrund beim Tippen nichts wegwirft
  const fokus = document.activeElement?.id;
  const werte = Object.fromEntries($$('input[id], textarea[id]', view).map((x) => [x.id, x.type === 'checkbox' ? x.checked : x.value]));
  queueMicrotask(() => {
    for (const [id, w] of Object.entries(werte)) {
      const el = document.getElementById(id);
      if (!el || !view.contains(el) || !/^(q|s)-/.test(id) || el.type === 'checkbox') continue;
      el.value = w;
    }
    if (fokus && view.contains(document.getElementById(fokus))) document.getElementById(fokus).focus();
  });
  $('#btn-back').hidden = r.v === 'start';
  fab.hidden = ['einstellungen', 'fragen', 'wichtig', 'papierkorb'].includes(r.v);
  if (r.v === 'start') { $('#title').textContent = 'Projektliste'; view.innerHTML = startHtml(); fab.onclick = () => projektBlatt(); }
  if (r.v === 'projekt') { const p = projekt(r.id); $('#title').textContent = p.name; view.innerHTML = projektHtml(p); fab.onclick = () => eintragBlatt(null, p); }
  if (r.v === 'inbox') { $('#title').textContent = 'Ideen'; view.innerHTML = inboxHtml(); fab.onclick = () => eintragBlatt(null, null); }
  if (r.v === 'fragen') { $('#title').textContent = 'Fragen von Claude'; view.innerHTML = fragenHtml(); }
  if (r.v === 'wichtig') { $('#title').textContent = 'Wichtig'; view.innerHTML = wichtigHtml(); }
  if (r.v === 'papierkorb') { $('#title').textContent = 'Papierkorb'; view.innerHTML = papierkorbHtml(); }
  if (r.v === 'einstellungen') { $('#title').textContent = 'Einstellungen'; view.innerHTML = einstellungenHtml(); }
  binden(view, r);
}

function zaehle(p) {
  let offen = 0, fertig = 0, fragen = 0, plaene = 0;
  for (const s of lebend(p.sections)) for (const it of lebend(s.items)) {
    if (it.status === 'erledigt') fertig++; else offen++;
    if (it.status === 'frage') fragen++;
    if (it.status === 'plan') plaene++;
  }
  return { offen, fertig, fragen, plaene };
}

function startHtml() {
  let h = '';
  if (!cfgOk()) {
    const nurSchluessel = istServer() && serverUrl() && !S.cfg.schluessel;
    h += `<div class="card pad"><b>${nurSchluessel ? 'Fast fertig – nur noch der Schlüssel fehlt.' : 'Noch nicht verbunden.'}</b>
      <div style="color:var(--muted);font-size:14px;margin:4px 0 10px">Deine Einträge bleiben bis dahin nur auf diesem Gerät. Verbinde die App, damit Claude zu Hause mitlesen kann.${AUF_HAUPTADRESSE ? '' : `<br>Tipp: Öffne die App am besten immer über <a href="${APP_HOME}">${APP_HOME.replace('https://', '')}</a> – Einstellungen werden pro Adresse gespeichert.`}</div>
      <button class="btn primary small" data-go="#/einstellungen">Jetzt verbinden</button></div>`;
  } else if (S.syncFehler && $('#sync-state').classList.contains('err')) {
    h += `<div class="card pad" style="border-color:var(--red)"><b>Synchronisieren fehlgeschlagen</b><div style="font-size:14px;color:var(--muted)">${esc(S.syncFehler)}</div></div>`;
  }
  h += `<div class="card"><div class="quick" style="border-top:0"><input id="q-suche" type="search" placeholder="Alle Punkte durchsuchen …" value="${esc(S.suche || '')}"></div></div>`;
  if (S.suche?.trim()) return h + suchHtml(S.suche.trim().toLowerCase());
  const fragen = alleEintraege().filter((x) => x.item.status === 'frage');
  const plaene = alleEintraege().filter((x) => x.item.status === 'plan');
  if (fragen.length || plaene.length) {
    h += `<div class="card"><div class="project" data-go="#/fragen">
      <span class="dot" style="background:var(--orange)"></span>
      <div class="body"><div class="name">Claude wartet auf dich</div>
      <div class="meta">${[fragen.length && fragen.length + ' Frage' + (fragen.length > 1 ? 'n' : ''), plaene.length && plaene.length + ' Plan' + (plaene.length > 1 ? 'e' : '') + ' zur Freigabe'].filter(Boolean).join(' · ')}</div></div>${icon.chev}</div></div>`;
  }
  const wichtig = wichtigListe();
  if (wichtig.length) {
    h += `<div class="card"><div class="project" data-go="#/wichtig">
      <span class="dot" style="background:var(--red)"></span>
      <div class="body"><div class="name">Wichtig</div><div class="meta">${wichtig.length} offen mit hoher Priorität – aus allen Projekten</div></div>${icon.chev}</div></div>`;
  }
  const inbox = lebend(S.doc.inbox).filter((x) => x.status !== 'erledigt');
  h += `<div class="card"><div class="project" data-go="#/inbox">
    <span class="dot" style="background:var(--muted)"></span>
    <div class="body"><div class="name">Ideen</div><div class="meta">${inbox.length ? `${inbox.length} Idee${inbox.length > 1 ? 'n' : ''} · antippen zum Weiterspinnen` : 'Einfälle festhalten und weiterspinnen'}</div></div>${icon.chev}</div></div>`;

  const projekte = lebend(S.doc.projects).sort(nachPos);
  const aktiv = projekte.filter((p) => !p.archived);
  const archiv = projekte.filter((p) => p.archived);
  h += `<div class="label">Projekte</div>`;
  if (!aktiv.length) {
    h += `<div class="card empty"><h3>Noch keine Projekte</h3>Tippe unten rechts auf <b>+</b>, um dein erstes Projekt anzulegen.</div>`;
  } else {
    h += `<div class="card">${aktiv.map(projektZeile).join('')}</div>`;
  }
  if (archiv.length) {
    h += `<div class="toolbar"><button class="chip ${S.zeigeArchiv ? 'on' : ''}" data-act="archiv">Archiv (${archiv.length})</button></div>`;
    if (S.zeigeArchiv) h += `<div class="card">${archiv.map(projektZeile).join('')}</div>`;
  }
  const muell = papierkorbListe().length;
  if (muell) h += `<div class="toolbar"><button class="chip" data-go="#/papierkorb">Papierkorb (${muell})</button></div>`;
  return h;
}

/** Alle offenen Punkte mit hoher Priorität, aus allen aktiven Projekten + Inbox */
function wichtigListe() {
  return [
    ...lebend(S.doc.inbox).map((item) => ({ item, project: { name: 'Ideen' } })),
    ...alleEintraege().filter(({ project }) => !project.archived),
  ].filter(({ item }) => item.priority === 'hoch' && item.status !== 'erledigt');
}
function wichtigHtml() {
  const l = wichtigListe();
  if (!l.length) return '<div class="card empty"><h3>Nichts Dringendes</h3>Punkte mit Priorität „Hoch“ landen hier.</div>';
  return `<div class="card">${l.map(({ item, project }) =>
    eintragZeile(item).replace('<div class="t">', `<div style="font-size:12px;color:var(--muted)">${esc(project.name)}</div><div class="t">`)).join('')}</div>`;
}

/** Gelöschte Projekte und Punkte (30 Tage), neueste zuerst */
function papierkorbListe() {
  const l = [];
  const punkte = (items, name) => (items || []).filter((it) => it.deleted && !it.verschoben).forEach((it) => l.push({ art: 'punkt', ent: it, wo: name }));
  punkte(S.doc.inbox, 'Ideen');
  for (const p of S.doc.projects || []) {
    if (p.deleted) { l.push({ art: 'projekt', ent: p, wo: 'Projekt' }); continue; }
    for (const sec of lebend(p.sections)) punkte(sec.items, p.name);
  }
  return l.sort((a, b) => String(b.ent.updated).localeCompare(String(a.ent.updated)));
}
function papierkorbHtml() {
  const l = papierkorbListe();
  if (!l.length) return '<div class="card empty"><h3>Papierkorb ist leer</h3>Gelöschtes bleibt hier 30 Tage.</div>';
  return `<div class="toolbar"><span style="color:var(--muted);font-size:14px">Wird nach 30 Tagen endgültig entfernt.</span></div>
    <div class="card">${l.map(({ art, ent, wo }) => `<div class="item">
      <div class="body"><div style="font-size:12px;color:var(--muted)">${esc(wo)} · gelöscht ${esc(datum(ent.updated))}</div>
      <div class="t">${esc(art === 'projekt' ? ent.name : ent.title)}</div></div>
      <button class="chip" data-wiederher="${ent.id}">Zurückholen</button></div>`).join('')}</div>`;
}

function suchHtml(q) {
  const treffer = [
    ...lebend(S.doc.inbox).map((item) => ({ item, project: { name: 'Ideen' } })),
    ...alleEintraege(),
  ].filter(({ item }) => [item.title, item.description, item.notes].some((t) => String(t || '').toLowerCase().includes(q)));
  if (!treffer.length) return '<div class="card empty">Nichts gefunden.</div>';
  return `<div class="label">${treffer.length} Treffer</div><div class="card">${treffer.map(({ item, project }) =>
    eintragZeile(item).replace('<div class="t">', `<div style="font-size:12px;color:var(--muted)">${esc(project.name)}</div><div class="t">`)).join('')}</div>`;
}

function projektZeile(p) {
  const z = zaehle(p);
  const meta = [`${z.offen} offen`, z.fertig && `${z.fertig} erledigt`, p.folder && p.folder].filter(Boolean).join(' · ');
  return `<div class="project" data-go="#/p/${p.id}">
    <span class="dot" style="background:${esc(p.color || FARBEN[0])}"></span>
    <div class="body"><div class="name">${esc(p.name)}</div><div class="meta">${esc(meta)}</div></div>
    ${z.fragen ? `<span class="badge frage">${z.fragen} ?</span>` : ''}
    ${p.auto ? '<span class="badge auto">Auto</span>' : ''}${icon.chev}</div>`;
}

function eintragZeile(it) {
  const tags = [];
  if (it.status !== 'offen' && it.status !== 'erledigt') tags.push(`<span class="badge ${it.status}">${STATUS[it.status] || it.status}</span>`);
  const erg = lebend(it.log).length;
  if (erg) tags.push(`<span class="badge">${erg} Ergänzung${erg > 1 ? 'en' : ''}</span>`);
  return `<div class="item ${it.status === 'erledigt' ? 'done' : ''}" data-item="${it.id}">
    <span class="prio ${esc(it.priority)}"></span>
    <button class="check" data-toggle="${it.id}" aria-label="Abhaken">${icon.check}</button>
    <div class="body"><div class="t">${esc(it.title)}</div>
      ${it.description ? `<div class="d">${esc(it.description)}</div>` : ''}
      ${tags.length ? `<div class="tags">${tags.join('')}</div>` : ''}</div></div>`;
}

function sortiert(items) {
  return lebend(items)
    .filter((it) => S.zeigeErledigt || it.status !== 'erledigt')
    .sort((a, b) => (a.status === 'erledigt') - (b.status === 'erledigt')
      || (a.status === 'frage' ? -1 : 0) - (b.status === 'frage' ? -1 : 0)
      || PRIO_RANG[a.priority] - PRIO_RANG[b.priority]
      || String(a.created).localeCompare(String(b.created)));
}

function projektHtml(p) {
  const z = zaehle(p);
  let h = `<div class="toolbar">
    <span class="badge ${p.mode === 'plan' ? 'plan' : 'auto'}">${MODUS[p.mode || 'selbststaendig'][0]}</span>
    ${p.auto ? '<span class="badge auto">Neue Punkte automatisch</span>' : ''}
    <span class="grow"></span>
    <button class="chip ${S.zeigeErledigt ? 'on' : ''}" data-act="erledigt">Erledigte (${z.fertig})</button>
    <button class="chip" data-act="projekt-bearbeiten">Bearbeiten</button></div>`;
  if (p.description || p.folder) {
    h += `<div class="card pad" style="font-size:14px">${p.description ? esc(p.description) : ''}
      ${p.folder ? `<div style="color:var(--muted);margin-top:4px">📁 ${esc(p.folder)}</div>` : ''}</div>`;
  }
  const abschnitte = lebend(p.sections).sort(nachPos);
  for (const s of abschnitte) {
    const items = sortiert(s.items);
    const offen = lebend(s.items).filter((i) => i.status !== 'erledigt').length;
    h += `<div class="card" data-section="${s.id}">
      <div class="section-head"><h2>${esc(s.name)}</h2><span class="count">${offen}</span>
        <button class="icon-btn" data-section-menu="${s.id}" aria-label="Abschnitt bearbeiten">${icon.mehr}</button></div>
      ${items.map(eintragZeile).join('')}
      <div class="quick"><input placeholder="Neuer Punkt …" data-quick="${s.id}" id="q-${s.id}" enterkeyhint="done">${micHtml('#q-' + s.id)}</div></div>`;
  }
  h += `<button class="btn" data-act="abschnitt-neu" style="width:100%">+ Abschnitt hinzufügen</button>`;
  return h;
}

function ideeZeile(it) {
  const erg = lebend(it.log);
  const letzte = erg[erg.length - 1];
  return eintragZeile(it).replace(/<\/div><\/div>$/, `
      <div class="herkunft">${herkunft(it.createdBy, it.createdFrom, it.created)}</div>
      ${letzte ? `<div class="letzte">↳ ${esc(String(letzte.text).slice(0, 90))}${String(letzte.text).length > 90 ? ' …' : ''}
        <span>${herkunft(letzte.by, letzte.von, letzte.at)}</span></div>` : ''}</div></div>`);
}
function inboxHtml() {
  // neueste Aktivität zuerst: was gerade ergänzt wurde, steht oben
  const aktiv = (it) => String(lebend(it.log).slice(-1)[0]?.at || it.created);
  const items = sortiert(S.doc.inbox).sort((a, b) => (a.status === 'erledigt') - (b.status === 'erledigt') || aktiv(b).localeCompare(aktiv(a)));
  const fertig = lebend(S.doc.inbox).filter((i) => i.status === 'erledigt').length;
  return `<div class="toolbar"><span style="color:var(--muted);font-size:14px">Einfall aufschreiben – antippen, um etwas zu ergänzen. Fertig gedacht? In ein Projekt verschieben.</span>
    <span class="grow"></span><button class="chip ${S.zeigeErledigt ? 'on' : ''}" data-act="erledigt">Erledigte (${fertig})</button></div>
    <div class="card">
    <div class="quick" style="border-top:0"><input placeholder="Neue Idee …" data-quick="inbox" id="q-inbox" enterkeyhint="done">${micHtml('#q-inbox')}</div>
    ${items.length ? items.map(ideeZeile).join('') : '<div class="empty">Noch keine Ideen – schreib oben die erste rein.</div>'}</div>`;
}

function fragenHtml() {
  const liste = alleEintraege().filter((x) => x.item.status === 'frage' || x.item.status === 'plan');
  if (!liste.length) return '<div class="card empty"><h3>Alles beantwortet</h3>Claude hat gerade keine offenen Fragen.</div>';
  return liste.map(({ item, project }) => `<div class="card pad" data-item="${item.id}" style="cursor:pointer">
    <div style="font-size:13px;color:var(--muted)">${esc(project.name)}</div>
    <div style="font-weight:600;margin:2px 0 8px">${esc(item.title)}</div>
    ${item.status === 'frage'
      ? `<div class="question">${esc(item.question || 'Claude hat eine Frage – siehe Notizen.')}</div>`
      : `<div class="question" style="background:color-mix(in srgb,var(--violet) 12%,transparent)"><b>Plan:</b> ${esc(letzterLog(item) || 'siehe Notizen')}</div>`}
    <div style="margin-top:8px"><span class="badge ${item.status}">${STATUS[item.status]}</span> – tippen zum Antworten</div></div>`).join('');
}
const letzterLog = (it) => (it.log || []).slice(-1)[0]?.text;

function einstellungenHtml() {
  const c = S.cfg;
  const theme = localStorage.getItem('pl_theme') || 'auto';
  const sh = S.doc.settings.sharing || { enabled: false, members: [] };
  const istAdmin = !S.doc.settings.admin || S.doc.settings.admin === (c.login || c.name);
  return `
  <div class="label">So geht's</div>
  <div class="card pad" style="font-size:14px;line-height:1.5">
    <b>+</b> unten rechts: neues Projekt bzw. neuer Punkt · <b>Kreis</b> antippen: erledigt (mit Rückgängig)<br>
    <b>Punkt</b> antippen: bearbeiten, Priorität, verschieben, löschen · 🎤 = diktieren<br>
    <b>Ideen</b>: Einfall aufschreiben, antippen und Ergänzungen dazuschreiben – mit Wer/Gerät/Wann · <b>Wichtig</b>: alles mit Priorität „Hoch“<br>
    <b>Claude</b>: am PC „schau in meine Projektliste“ – Fragen/Pläne von Claude erscheinen oben orange<br>
    Oben rechts <b>live</b> = Änderungen kommen in Sekunden auf allen Geräten an.
  </div>
  <div class="label">Darstellung</div>
  <div class="card pad">${segHtml('theme', { auto: 'Automatisch', hell: 'Hell', dunkel: 'Dunkel' }, theme)}</div>

  <div class="label">Du</div>
  <div class="card pad"><label class="field"><span>Dein Name (steht an deinen Einträgen)</span>
    <input id="s-name" value="${esc(c.name || '')}" placeholder="z. B. Alex"></label></div>

  <div class="label">Speicherort</div>
  <div class="card pad" style="display:flex;flex-direction:column;gap:12px">
    ${segHtml('art', { server: 'Eigener Server', github: 'GitHub' }, istServer() ? 'server' : 'github')}
    <div id="s-server" style="display:${istServer() ? 'flex' : 'none'};flex-direction:column;gap:12px">
      <label class="field"><span>Server-Adresse <span class="hint">(z. B. https://projektliste.xyz.ts.net – geht überall)</span></span>
        <input id="s-url" value="${esc(c.server || '')}" placeholder="https://projektliste.….ts.net" autocapitalize="off" autocomplete="off" spellcheck="false" inputmode="url"></label>
      <label class="field"><span>Schlüssel <span class="hint">(bleibt nur auf diesem Gerät)</span></span>
        <input id="s-key" type="password" value="${esc(c.schluessel || '')}" autocomplete="off"></label>
      <label class="field"><span>Heimnetz-Adresse <span class="hint">(optional, Ersatz falls das Internet weg ist)</span></span>
        <input id="s-heim" value="${esc(c.heimnetz || '')}" placeholder="http://192.168.178.…:8080" autocapitalize="off" autocomplete="off" spellcheck="false" inputmode="url"></label>
      <div class="hint" style="font-size:12px;color:var(--muted)">Die Server-Adresse geht zu Hause und unterwegs, ohne VPN. Änderungen ohne Verbindung werden gemerkt und automatisch gesendet, sobald einer der beiden Wege wieder geht.${IN_APP && !heimnetzFaehig() ? '<br><b style="color:var(--amber,#e0a030)">Für das Heimnetz brauchst du die neue Android-App – siehe unten „Android-App herunterladen“.</b>' : ''}${!IN_APP && location.protocol === 'https:' ? '<br>Hinweis: Im Browser geht das Heimnetz nur, wenn du die App über die Heimnetz-Adresse öffnest.' : ''}</div>
    </div>
    <div id="s-github" style="display:${istServer() ? 'none' : 'flex'};flex-direction:column;gap:12px">
    <div class="row">
      <label class="field"><span>Benutzer / Organisation</span><input id="s-owner" value="${esc(c.owner || '')}" autocapitalize="off" autocomplete="off" spellcheck="false"></label>
      <label class="field"><span>Daten-Repo</span><input id="s-repo" value="${esc(c.repo || 'projektliste-daten')}" autocapitalize="off" autocomplete="off" spellcheck="false"></label>
    </div>
    <label class="field"><span>Datei im Repo</span><input id="s-path" value="${esc(c.path || 'liste.json')}" autocapitalize="off" spellcheck="false"></label>
    <label class="field"><span>Zugriffs-Token <span class="hint">(bleibt nur auf diesem Gerät)</span></span>
      <input id="s-token" type="password" value="${esc(c.token || '')}" autocomplete="off" placeholder="github_pat_…"></label>
    <details><summary style="cursor:pointer;color:var(--accent)">So bekommst du den Token</summary>
      <ol class="steps">
        <li>Auf GitHub: <b>Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token</b>
          (<a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">direkt öffnen</a>).</li>
        <li><b>Repository access → Only select repositories →</b> nur dein Daten-Repo wählen.</li>
        <li><b>Permissions → Contents → Read and write.</b> Sonst nichts.</li>
        <li>Token kopieren und hier einfügen.</li>
      </ol>
    </details>
    </div>
    <div class="actions"><button class="btn primary" data-act="verbinden">Speichern &amp; verbinden</button></div>
    <div id="s-status" style="font-size:14px;color:var(--muted)">${cfgOk()
      ? (S.letzterSync ? 'Zuletzt synchronisiert: ' + new Date(S.letzterSync).toLocaleTimeString('de-DE') : 'Verbunden') + (istServer() ? ' · eigener Server' + (S.verbindung ? ' (' + S.verbindung + ')' : '') : (c.login ? ' · GitHub: ' + esc(c.login) : ''))
      : 'Nicht verbunden'}</div>
  </div>

  <div class="label">Teilen <span class="badge" style="margin-left:6px">vorbereitet</span></div>
  <div class="card pad" style="display:flex;flex-direction:column;gap:10px">
    <label class="switch"><span>Mit anderen teilen<small>Andere können Projekte sehen und Punkte hinzufügen.</small></span>
      <input type="checkbox" id="s-share" ${sh.enabled ? 'checked' : ''} ${istAdmin ? '' : 'disabled'}></label>
    <label class="field"><span>Mitglieder (GitHub-Namen, einer pro Zeile)</span>
      <textarea id="s-members" ${istAdmin ? '' : 'disabled'} placeholder="github-name">${esc((sh.members || []).join('\n'))}</textarea></label>
    <div style="font-size:13px;color:var(--muted)">Admin: <b>${esc(S.doc.settings.admin || c.login || 'du (wird beim Verbinden gesetzt)')}</b>.
      Mitglieder brauchen Zugriff auf das Daten-Repo (GitHub → Repo → Settings → Collaborators) und einen eigenen Token.
      ${istAdmin ? '' : 'Nur der Admin kann das ändern.'}</div>
    ${istAdmin ? '<div class="actions"><button class="btn small" data-act="teilen-speichern">Teilen speichern</button></div>' : ''}
  </div>

  <div class="label">Daten</div>
  <div class="card pad" style="display:flex;gap:8px;flex-wrap:wrap">
    <button class="btn small" data-act="sync">Jetzt synchronisieren</button>
    ${IN_APP ? '' : '<button class="btn small" data-act="export">Als JSON exportieren</button>'}
  </div>
  <div class="label">App</div>
  ${ANDROID_BROWSER || (IN_APP && !heimnetzFaehig()) ? `<div class="card pad"><b>${IN_APP ? 'Neue Android-App verfügbar' : 'Als echte Android-App'}</b>
    <div style="font-size:14px;color:var(--muted);margin:4px 0 10px">${IN_APP ? 'Die neue App kann zu Hause auch ohne VPN synchronisieren. APK herunterladen und drüber installieren – deine Einträge und Einstellungen bleiben.' : 'APK herunterladen, öffnen und installieren (einmalig „Unbekannte Apps installieren“ erlauben). Danach Server-Adresse und Schlüssel in der App neu eintragen.'}</div>
    <a class="btn primary small" href="${APK_URL}" target="_blank" rel="noopener" style="text-decoration:none;display:inline-block">Android-App herunterladen</a></div>` : ''}
  <div class="card pad" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
    <span style="flex:1">Version <b>${VERSION}</b>${IN_APP ? ' · Android-App' : ''}</span>
    <button class="btn small" data-act="update">Nach Updates suchen</button>
  </div>`;
}

/* ---------------------------------------------------------------- Ereignisse */
function binden(view, r) {
  $$('[data-go]', view).forEach((el) => el.addEventListener('click', () => geh(el.dataset.go)));
  $$('[data-item]', view).forEach((el) => el.addEventListener('click', (e) => {
    if (e.target.closest('[data-toggle]')) return;
    const f = findeEintrag(el.dataset.item);
    if (f) eintragBlatt(f.item, f.project, f.section);
  }));
  $$('[data-toggle]', view).forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const f = findeEintrag(b.dataset.toggle);
    if (!f) return;
    const it = f.item;
    const vorher = { status: it.status, doneAt: it.doneAt || '' };
    if (it.status === 'erledigt') { it.status = 'offen'; it.doneAt = ''; }
    else {
      it.status = 'erledigt'; it.doneAt = jetzt();
      toast('Erledigt ✓', () => { Object.assign(it, vorher); aendern(it); });
    }
    aendern(it);
  }));
  $$('[data-quick]', view).forEach((inp) => inp.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !inp.value.trim()) return;
    const titel = inp.value.trim();
    const ziel = inp.dataset.quick;
    inp.value = '';
    if (ziel === 'inbox') S.doc.inbox.push(neuerEintrag(titel));
    else {
      const p = projekt(r.id);
      const s = p.sections.find((x) => x.id === ziel);
      s.items.push(neuerEintrag(titel));
    }
    aendern();
    const neu = $(`[data-quick="${ziel}"]`);
    neu?.focus();
  }));
  $('#q-suche', view)?.addEventListener('input', (e) => { S.suche = e.target.value; render(); });
  $$('[data-section-menu]', view).forEach((b) => b.addEventListener('click', () => abschnittBlatt(projekt(r.id), b.dataset.sectionMenu)));
  micBinden(view);
  segBinden(view, (name, wert) => {
    if (name === 'theme') { localStorage.setItem('pl_theme', wert); document.documentElement.dataset.theme = wert; }
    if (name === 'art') {
      $('#s-server').style.display = wert === 'server' ? 'flex' : 'none';
      $('#s-github').style.display = wert === 'server' ? 'none' : 'flex';
    }
  });
  $$('[data-act]', view).forEach((b) => b.addEventListener('click', () => aktion(b.dataset.act, r)));
  $$('[data-wiederher]', view).forEach((b) => b.addEventListener('click', () => {
    const e = papierkorbListe().find((x) => x.ent.id === b.dataset.wiederher)?.ent;
    if (!e) return;
    e.deleted = false;
    aendern(e);
    toast('Zurückgeholt ✓');
  }));
}

async function aktion(act, r) {
  if (act === 'erledigt') { S.zeigeErledigt = !S.zeigeErledigt; render(); }
  if (act === 'archiv') { S.zeigeArchiv = !S.zeigeArchiv; render(); }
  if (act === 'projekt-bearbeiten') projektBlatt(projekt(r.id));
  if (act === 'abschnitt-neu') abschnittBlatt(projekt(r.id), null);
  if (act === 'update') pruefeUpdate(true);
  if (act === 'sync') { const ok = await syncJetzt(); toast(ok ? 'Synchronisiert' : 'Fehler: ' + (S.syncFehler || 'unbekannt')); render(); }
  if (act === 'export') {
    const blob = new Blob([JSON.stringify(S.doc, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'projektliste-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
  }
  if (act === 'teilen-speichern') {
    S.doc.settings.sharing = {
      enabled: $('#s-share').checked,
      members: $('#s-members').value.split(/\s+/).map((x) => x.trim()).filter(Boolean),
    };
    aendern(S.doc);
    toast('Gespeichert');
  }
  if (act === 'verbinden') {
    S.cfg = {
      ...S.cfg,
      name: $('#s-name').value.trim(),
      owner: $('#s-owner').value.trim(),
      repo: $('#s-repo').value.trim(),
      path: $('#s-path').value.trim() || 'liste.json',
      token: $('#s-token').value.trim(),
      art: segWert(document, 'art'),
      server: $('#s-url').value.trim(),
      heimnetz: $('#s-heim').value.trim(),
      schluessel: $('#s-key').value.replace(/\s+/g, ''),   // auch Zeilenumbrüche/Leerzeichen vom Kopieren weg
    };
    const st = $('#s-status');
    const knopf = document.querySelector('[data-act="verbinden"]');
    if (knopf) knopf.disabled = true;
    st.textContent = 'Prüfe Verbindung …';
    st.style.color = '';
    try {
      if (!istServer()) {
        const u = await fetch('https://api.github.com/user', { headers: ghHeaders() });
        if (u.ok) S.cfg.login = (await u.json()).login;
      }
      localStorage.setItem('pl_cfg', JSON.stringify(S.cfg));
      S.syncFehler = '';
      if (!(await syncJetzt())) throw new Error(S.syncFehler || 'Verbindung fehlgeschlagen');
      const ich = S.cfg.login || S.cfg.name;
      if (!S.doc.settings.admin && ich) { S.doc.settings.admin = ich; aendern(S.doc); }
      toast('Verbunden ✓');
      render();
    } catch (e) {
      st.textContent = 'Fehler: ' + e.message;
      st.style.color = 'var(--red)';
    } finally {
      if (knopf) knopf.disabled = false;
    }
  }
}

/* ---------------------------------------------------------------- Blätter */
function projektBlatt(p) {
  const neu = !p;
  const farbe = p?.color || FARBEN[lebend(S.doc.projects).length % FARBEN.length];
  blatt(`<h3>${neu ? 'Neues Projekt' : 'Projekt bearbeiten'}</h3>
    <label class="field"><span>Name</span><input id="p-name" value="${esc(p?.name || '')}" required ${neu ? 'autofocus' : ''} placeholder="z. B. Fitness-App"></label>
    <label class="field"><span>Kurze Beschreibung</span><textarea id="p-desc" placeholder="Worum geht es?">${esc(p?.description || '')}</textarea></label>
    <label class="field"><span>Ordner auf dem PC <span class="hint">(optional – dort arbeitet Claude)</span></span>
      <input id="p-folder" value="${esc(p?.folder || '')}" placeholder="C:\\Users\\…\\meine-app" autocapitalize="off" spellcheck="false"></label>
    <label class="field"><span>GitHub-Repo des Projekts <span class="hint">(optional)</span></span>
      <input id="p-repo" value="${esc(p?.repo || '')}" placeholder="name/repo" autocapitalize="off" spellcheck="false"></label>
    <div class="field"><span>Farbe</span><div style="display:flex;gap:8px;flex-wrap:wrap">${FARBEN.map((f) =>
      `<button type="button" data-farbe="${f}" style="width:30px;height:30px;border-radius:50%;border:3px solid ${f === farbe ? 'var(--text)' : 'transparent'};background:${f};cursor:pointer"></button>`).join('')}</div></div>
    <div class="field"><span>Wie soll Claude arbeiten?</span>${segHtml('modus', MODUS, p?.mode || 'selbststaendig')}
      <span class="hint" id="p-modus-hint">${MODUS[p?.mode || 'selbststaendig'][1]}</span></div>
    <label class="switch"><span>Neue Punkte automatisch bearbeiten<small>Claude schaut regelmäßig nach und legt los (PC muss an sein).</small></span>
      <input type="checkbox" id="p-auto" ${p?.auto ? 'checked' : ''}></label>
    ${neu ? `<label class="field"><span>Abschnitte <span class="hint">(einer pro Zeile)</span></span><textarea id="p-sections">Ideen\nTo-do\nBugs</textarea></label>` : ''}
    <div class="actions">
      ${!neu ? `<button type="button" class="btn danger left" id="p-del">Löschen</button>
        <button type="button" class="btn" id="p-arch">${p.archived ? 'Aus Archiv holen' : 'Archivieren'}</button>` : ''}
      <button class="btn" data-close>Abbrechen</button>
      <button class="btn primary" id="p-save">${neu ? 'Anlegen' : 'Speichern'}</button></div>`, (f) => {
    let gewFarbe = farbe;
    $$('[data-farbe]', f).forEach((b) => b.addEventListener('click', () => {
      gewFarbe = b.dataset.farbe;
      $$('[data-farbe]', f).forEach((x) => { x.style.borderColor = x === b ? 'var(--text)' : 'transparent'; });
    }));
    segBinden(f, (n, w) => { $('#p-modus-hint', f).textContent = MODUS[w][1]; });
    $('#p-save', f).addEventListener('click', (e) => {
      e.preventDefault();
      const name = $('#p-name', f).value.trim();
      if (!name) { $('#p-name', f).focus(); return; }
      const t = jetzt();
      const ziel = p || {
        id: uid(), created: t, sections: [], archived: false, deleted: false, createdBy: autor(),
        pos: Math.max(0, ...S.doc.projects.map((x) => x.pos ?? 0)) + 1,
      };
      Object.assign(ziel, {
        name, description: $('#p-desc', f).value.trim(), folder: $('#p-folder', f).value.trim(),
        repo: $('#p-repo', f).value.trim(), color: gewFarbe, mode: segWert(f, 'modus'), auto: $('#p-auto', f).checked,
      });
      if (neu) {
        $('#p-sections', f).value.split('\n').map((x) => x.trim()).filter(Boolean).forEach((n, i) =>
          ziel.sections.push({ id: uid(), name: n, pos: i, created: t, updated: t, items: [] }));
        if (!ziel.sections.length) ziel.sections.push({ id: uid(), name: 'To-do', pos: 0, created: t, updated: t, items: [] });
        S.doc.projects.push(ziel);
      }
      sheet.close();
      aendern(ziel);
      if (neu) geh('#/p/' + ziel.id);
    });
    if (!neu) {
      $('#p-del', f).addEventListener('click', (e) => {
        e.preventDefault();
        if (!confirm(`Projekt „${p.name}“ mit allen Punkten löschen?`)) return;
        p.deleted = true;
        sheet.close();
        aendern(p);
        geh('#/');
      });
      $('#p-arch', f).addEventListener('click', (e) => {
        e.preventDefault();
        p.archived = !p.archived;
        sheet.close();
        aendern(p);
        if (p.archived) geh('#/');
      });
    }
  });
}

function abschnittBlatt(p, sid) {
  const s = sid ? p.sections.find((x) => x.id === sid) : null;
  blatt(`<h3>${s ? 'Abschnitt bearbeiten' : 'Neuer Abschnitt'}</h3>
    <label class="field"><span>Name</span><input id="a-name" value="${esc(s?.name || '')}" autofocus placeholder="z. B. Design"></label>
    <div class="actions">
      ${s ? `<button type="button" class="btn danger left" id="a-del">Löschen</button>
        <button type="button" class="btn" id="a-up">↑</button><button type="button" class="btn" id="a-down">↓</button>` : ''}
      <button class="btn" data-close>Abbrechen</button><button class="btn primary" id="a-save">Speichern</button></div>`, (f) => {
    $('#a-save', f).addEventListener('click', (e) => {
      e.preventDefault();
      const name = $('#a-name', f).value.trim();
      if (!name) return;
      const t = jetzt();
      if (s) { s.name = name; sheet.close(); aendern(s); return; }
      const neu = { id: uid(), name, pos: Math.max(-1, ...p.sections.map((x) => x.pos ?? 0)) + 1, created: t, updated: t, items: [] };
      p.sections.push(neu);
      sheet.close();
      aendern(neu);
    });
    if (s) {
      $('#a-del', f).addEventListener('click', (e) => {
        e.preventDefault();
        const n = lebend(s.items).length;
        if (n && !confirm(`Abschnitt „${s.name}“ mit ${n} Punkt(en) löschen?`)) return;
        s.deleted = true;
        sheet.close();
        aendern(s);
      });
      const schiebe = (d) => (e) => {
        e.preventDefault();
        const liste = lebend(p.sections).sort(nachPos);
        liste.forEach((x, i) => { x.pos = i; });
        const i = liste.indexOf(s), j = i + d;
        if (j < 0 || j >= liste.length) return;
        [liste[i].pos, liste[j].pos] = [liste[j].pos, liste[i].pos];
        const t = jetzt();
        liste.forEach((x) => { x.updated = t; });
        sheet.close();
        aendern();
      };
      $('#a-up', f).addEventListener('click', schiebe(-1));
      $('#a-down', f).addEventListener('click', schiebe(1));
    }
  });
}

function eintragBlatt(it, p, s) {
  const neu = !it;
  const abschnitte = p ? lebend(p.sections).sort(nachPos) : [];
  const projekte = lebend(S.doc.projects).filter((x) => !x.archived).sort(nachPos);
  // Ziel-Auswahl: im Projekt = Abschnitte; in der Inbox = Projekte/Abschnitte (verschieben)
  const zielOptionen = p
    ? abschnitte.map((x) => `<option value="${p.id}|${x.id}" ${s?.id === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')
      + '<option value="inbox|">→ zu den Ideen</option>'
    : '<option value="inbox|" selected>Ideen</option>' + projekte.map((pp) => lebend(pp.sections).sort(nachPos)
      .map((x) => `<option value="${pp.id}|${x.id}">${esc(pp.name)} → ${esc(x.name)}</option>`).join('')).join('');
  const logZeile = (l) => `<div class="log"><div class="when">${herkunft(l.by, l.von, l.at)}</div>${esc(l.text)}</div>`;
  const log = lebend(it?.log).map(logZeile).join('');
  const istIdee = !p;
  blatt(`<h3>${neu ? (istIdee ? 'Neue Idee' : 'Neuer Punkt') : (istIdee ? 'Idee' : 'Punkt')}</h3>
    ${it?.status === 'frage' ? `<div class="question"><b>Claude fragt:</b> ${esc(it.question || '(siehe Notizen)')}
      <label class="field" style="margin-top:8px"><span>Deine Antwort</span>
      <div style="display:flex;gap:4px"><textarea id="e-answer" style="flex:1" autofocus>${esc(it.answer || '')}</textarea>${micHtml('#e-answer')}</div></label></div>` : ''}
    ${it?.status === 'plan' ? `<div class="question" style="background:color-mix(in srgb,var(--violet) 12%,transparent)">
      <b>Claude hat einen Plan geschrieben</b> (siehe Verlauf unten). Passt er?
      <div class="actions" style="justify-content:flex-start"><button type="button" class="btn primary small" id="e-ok">Plan freigeben</button></div></div>` : ''}
    <label class="field"><span>Titel</span>
      <div style="display:flex;gap:4px"><input id="e-title" value="${esc(it?.title || '')}" ${neu ? 'autofocus' : ''} placeholder="Was soll passieren?">${micHtml('#e-title')}</div></label>
    <label class="field"><span>Erklärung</span>
      <div style="display:flex;gap:4px;align-items:flex-start"><textarea id="e-desc" style="flex:1" placeholder="Kurz erklären, was gemeint ist …">${esc(it?.description || '')}</textarea>${micHtml('#e-desc')}</div></label>
    <label class="field"><span>Notizen</span>
      <div style="display:flex;gap:4px;align-items:flex-start"><textarea id="e-notes" style="flex:1" placeholder="Links, Details, Gedanken …">${esc(it?.notes || '')}</textarea>${micHtml('#e-notes')}</div></label>
    <div class="field"><span>Priorität</span>${segHtml('prio', PRIO, it?.priority || 'mittel')}</div>
    <div class="row">
      <label class="field"><span>Status</span><select id="e-status">${Object.entries(STATUS).map(([k, v]) =>
        `<option value="${k}" ${(it?.status || 'offen') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="field"><span>${p ? 'Abschnitt' : 'Wohin'}</span><select id="e-ziel">${zielOptionen}</select></label>
    </div>
    ${it ? `<div class="field"><span>Ergänzungen</span><div id="e-log">${log || '<div class="leer-log">Noch nichts ergänzt.</div>'}</div>
      <div style="display:flex;gap:4px;margin-top:6px"><input id="e-erg" style="flex:1" placeholder="Was kommt dazu? …" enterkeyhint="send">${micHtml('#e-erg')}
      <button type="button" class="btn small" id="e-erg-ok">Ergänzen</button></div></div>` : ''}
    ${it ? `<div style="font-size:12px;color:var(--muted)">Angelegt: ${herkunft(it.createdBy, it.createdFrom, it.created)} · geändert ${datum(it.updated)}</div>` : ''}
    <div class="actions">
      ${!neu ? '<button type="button" class="btn danger left" id="e-del">Löschen</button>' : ''}
      <button class="btn" data-close>Abbrechen</button><button class="btn primary" id="e-save">${neu ? 'Hinzufügen' : 'Speichern'}</button></div>`, (f) => {
    segBinden(f);
    // Ergänzung sofort speichern (Blatt bleibt offen, Live-Sync verteilt sie)
    const ergaenzen = () => {
      const feld = $('#e-erg', f);
      const text = feld?.value.trim();
      if (!text) return;
      const eintrag = { id: uid(), at: jetzt(), updated: jetzt(), by: autor(), von: geraet(), text };
      it.log = [...(it.log || []), eintrag];
      feld.value = '';
      $('.leer-log', f)?.remove();
      $('#e-log', f).insertAdjacentHTML('beforeend', logZeile(eintrag));
      aendern(it);
      toast('Ergänzt ✓');
    };
    $('#e-erg-ok', f)?.addEventListener('click', ergaenzen);
    $('#e-erg', f)?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ergaenzen(); } });
    const speichern = (extra) => {
      const titel = $('#e-title', f).value.trim();
      if (!titel) { $('#e-title', f).focus(); return; }
      const ziel = it || neuerEintrag(titel);
      const vorherStatus = ziel.status;
      Object.assign(ziel, {
        title: titel, description: $('#e-desc', f).value.trim(), notes: $('#e-notes', f).value.trim(),
        priority: segWert(f, 'prio'), status: $('#e-status', f).value,
      });
      const antwort = $('#e-answer', f)?.value.trim();
      if (antwort && vorherStatus === 'frage') {
        ziel.log = [...(ziel.log || []), { id: uid(), at: jetzt(), updated: jetzt(), by: autor(), von: geraet(), text: `Frage: ${ziel.question}\nAntwort: ${antwort}` }];
        ziel.question = ''; ziel.answer = '';
        if (ziel.status === 'frage') ziel.status = 'offen';
      }
      if (extra === 'freigeben') {
        ziel.status = 'freigegeben';
        ziel.log = [...(ziel.log || []), { id: uid(), at: jetzt(), updated: jetzt(), by: autor(), von: geraet(), text: 'Plan freigegeben ✓' }];
      }
      if (ziel.status === 'erledigt' && vorherStatus !== 'erledigt') ziel.doneAt = jetzt();
      // Ort bestimmen / verschieben
      const [zp, zs] = $('#e-ziel', f).value.split('|');
      const nachher = zp === 'inbox' ? S.doc.inbox : projekt(zp).sections.find((x) => x.id === zs).items;
      if (neu) nachher.push(ziel);
      else {
        const vorher = p ? s.items : S.doc.inbox;
        if (vorher !== nachher) {
          // Verschieben = alter Ort bekommt Tombstone, neuer Ort eine Kopie mit neuer ID
          // (so bleibt das Zusammenführen auf allen Geräten eindeutig)
          const kopie = { ...ziel, id: uid(), updated: jetzt() };
          ziel.deleted = true;
          ziel.verschoben = true;   // nicht im Papierkorb anzeigen
          nachher.push(kopie);
        }
      }
      sheet.close();
      aendern(ziel);
    };
    $('#e-save', f).addEventListener('click', (e) => { e.preventDefault(); speichern(); });
    $('#e-ok', f)?.addEventListener('click', (e) => { e.preventDefault(); speichern('freigeben'); toast('Plan freigegeben'); });
    $('#e-del', f)?.addEventListener('click', (e) => {
      e.preventDefault();
      it.deleted = true;
      sheet.close();
      aendern(it);
      toast('Gelöscht – liegt 30 Tage im Papierkorb', () => { it.deleted = false; aendern(it); });
    });
  });
}

/* ---------------------------------------------------------------- Updates */
// Neue Version veröffentlichen: VERSION hier + version.json (version, datum, neu[]) erhöhen, pushen. Fertig.
function vergleiche(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

async function holeVersion() {
  const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
  if (!r.ok) throw new Error(r.status);
  return r.json();
}

/** Gibt es eine neuere Handy-App (APK) als die installierte? */
const apkNeuer = (v) => IN_APP && v.apk && APK_VERSION && vergleiche(v.apk, APK_VERSION) > 0;

/** Neue Handy-App laden und Android-Installer öffnen – dort nur noch „Installieren“ tippen. */
async function apkUpdate(v, manuell) {
  const nochmal = JSON.parse(localStorage.getItem('pl_apk_versuch') || '{}');
  if (!manuell && nochmal.v === v.apk && Date.now() - nochmal.t < 6 * 3600e3) return;   // nicht dauernd nerven
  localStorage.setItem('pl_apk_versuch', JSON.stringify({ v: v.apk, t: Date.now() }));
  const plugin = widgetPlugin();
  if (!plugin?.apkInstallieren) {
    // ältere Handy-App kann sich noch nicht selbst aktualisieren → Download-Seite öffnen
    if (manuell) window.open(APK_URL, '_blank');
    return;
  }
  toast(`Neue Handy-App ${v.apk} wird geladen … gleich auf „Installieren“ tippen`);
  try {
    await plugin.apkInstallieren({ version: v.apk });
  } catch (e) {
    toast('App-Update fehlgeschlagen: ' + (e?.message || e));
  }
}

/**
 * Updates laufen automatisch:
 *  - Web-Inhalte: neu laden, sobald nichts getippt wird (Daten werden vorher gesichert)
 *  - Handy-App: APK laden, Installer öffnen
 * „Nach Updates suchen“ macht dasselbe sofort.
 */
async function pruefeUpdate(manuell = false) {
  if (location.protocol === 'file:') return;
  try {
    const v = await holeVersion();
    const web = vergleiche(v.version, VERSION) > 0;
    const apk = apkNeuer(v);
    if (apk) await apkUpdate(v, manuell);
    if (web) {
      const tippt = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) && document.activeElement.value;
      if (!manuell && (sheet.open || tippt)) { setTimeout(() => pruefeUpdate(), 60_000); return; }   // später nochmal
      // Schutz vor Neulade-Schleife, falls GitHub Pages die neuen Dateien noch nicht ausliefert
      const zuletzt = JSON.parse(localStorage.getItem('pl_auto_update') || '{}');
      if (!manuell && zuletzt.v === v.version && Date.now() - zuletzt.t < 15 * 60e3) return;
      localStorage.setItem('pl_auto_update', JSON.stringify({ v: v.version, t: Date.now() }));
      toast(`Aktualisiere auf ${v.version} …`);
      await installiereUpdate();
    } else if (manuell && !apk) toast(`Alles aktuell (${VERSION}${IN_APP && APK_VERSION ? ' · Handy-App ' + APK_VERSION : ''})`);
  } catch {
    if (manuell) toast('Update-Prüfung fehlgeschlagen – offline?');
  }
}

function neuListe(v) {
  return (v.neu || []).length ? `<ul style="margin:4px 0 0;padding-left:20px">${v.neu.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
}

function updateBlatt(v) {
  blatt(`<h3>🎉 Update verfügbar</h3>
    <div>Version <b>${esc(v.version)}</b>${v.datum ? ' vom ' + esc(new Date(v.datum).toLocaleDateString('de-DE')) : ''} – du hast ${VERSION}.</div>
    ${v.neu?.length ? `<div class="field"><span>Was ist neu</span>${neuListe(v)}</div>` : ''}
    <div style="font-size:13px;color:var(--muted)">Deine Einträge bleiben erhalten – sie liegen auf dem Gerät und auf GitHub, nicht in der App selbst.</div>
    <div class="actions"><button class="btn" id="u-spaeter">Später</button>
      <button class="btn primary" id="u-jetzt">Jetzt aktualisieren</button></div>`, (f) => {
    $('#u-spaeter', f).addEventListener('click', (e) => {
      e.preventDefault();
      localStorage.setItem('pl_update_spaeter', JSON.stringify({ v: v.version, t: Date.now() }));
      sheet.close();
    });
    $('#u-jetzt', f).addEventListener('click', async (e) => {
      e.preventDefault();
      e.target.disabled = true;
      e.target.textContent = 'Aktualisiere …';
      await installiereUpdate();
    });
  });
}

async function installiereUpdate() {
  speichereLokal();
  try { if (cfgOk()) await sync(); } catch { /* Daten sind lokal gesichert */ }
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update();
    if (window.caches) await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
  } catch { /* egal – Neuladen holt frische Dateien */ }
  location.reload();
}

async function zeigeNeuigkeiten() {
  const alt = localStorage.getItem('pl_version');
  localStorage.setItem('pl_version', VERSION);
  if (!alt || alt === VERSION) return;
  try {
    const v = await holeVersion();
    if (v.version !== VERSION) return;
    blatt(`<h3>Aktualisiert auf ${VERSION} ✓</h3>
      ${v.neu?.length ? `<div class="field"><span>Was ist neu</span>${neuListe(v)}</div>` : ''}
      <div class="actions"><button class="btn primary" data-close>Super</button></div>`);
  } catch { toast(`Aktualisiert auf ${VERSION}`); }
}

/* ---------------------------------------------------------------- Start */
$('#btn-back').addEventListener('click', () => {
  if (history.length > 1 && location.hash && location.hash !== '#/') history.back();
  else geh('#/');
});
$('#btn-settings').addEventListener('click', () => geh('#/einstellungen'));
if (IN_APP) {
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[target="_blank"]');
    if (!a) return;
    e.preventDefault();
    location.href = a.href;          // Capacitor öffnet fremde Adressen im normalen Browser
  });
}

ladeLokal();
async function serverSelbstErkennen() {
  if (IN_APP || AUF_HAUPTADRESSE || S.cfg.server || !/^https?:$/.test(location.protocol)) return;
  try {
    const r = await fetch('api/status', { cache: 'no-store' });
    if (r.ok && (await r.json()).ok) {
      S.cfg = { ...S.cfg, art: 'server', server: location.origin + location.pathname.replace(/[^/]*$/, '').replace(/\/$/, '') };
      localStorage.setItem('pl_cfg', JSON.stringify(S.cfg));
      render();
    }
  } catch { /* kein Projektliste-Server */ }
}
render();
serverSelbstErkennen().then(sync);
widgetAktion();
widgetPlanen();
document.addEventListener('visibilitychange', () => {
  // App wird geschlossen/gewechselt: Ungesendetes sofort hochladen, nicht erst nach der Wartezeit
  if (document.hidden) { if (localStorage.getItem('pl_ungesendet') === '1') { clearTimeout(syncTimer); sync(); } return; }
  planeSync(0);
  widgetAktion();
  if (Date.now() - (S.updateGeprueft || 0) > 30 * 60e3) { S.updateGeprueft = Date.now(); pruefeUpdate(); }
});
zeigeNeuigkeiten().then(() => setTimeout(() => { S.updateGeprueft = Date.now(); pruefeUpdate(); }, 2500));
setInterval(() => { if (!document.hidden) { S.updateGeprueft = Date.now(); pruefeUpdate(); } }, 30 * 60e3);
window.addEventListener('online', () => planeSync(0));
// WLAN/Mobilfunk-Wechsel (z. B. du kommst nach Hause): sofort senden
navigator.connection?.addEventListener?.('change', () => planeSync(1500));
// Rückfall, falls der Live-Kanal nicht läuft (z. B. GitHub als Speicherort)
setInterval(() => { if (!document.hidden && !sheet.open && !S.live) planeSync(0); }, 30_000);

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
}
