#!/usr/bin/env python3
"""Projektliste-Server: speichert liste.json und stellt die App bereit. Nur Python-Standardbibliothek.

  GET  /api/liste        -> {"doc": {...}, "version": "..."}
  PUT  /api/liste        <- {"doc": {...}, "version": "<die gelesene Version>"}   409 bei Konflikt
  GET  /api/status       -> {"ok": true}  (ohne Schlüssel, zum Prüfen)
  GET  /…                -> Dateien der App (Ordner APP_DIR), falls vorhanden

Schutz: jede /api/liste-Anfrage braucht "Authorization: Bearer <Schlüssel>". Der Schlüssel wird beim ersten
Start erzeugt und liegt in DATA_DIR/schluessel.txt. Gedacht für den Betrieb hinter Tailscale (tailscale serve).
Täglich wird eine Sicherung in DATA_DIR/sicherungen/ abgelegt (die letzten 60 bleiben).
"""
import datetime as dt
import hashlib
import hmac
import json
import mimetypes
import os
import secrets
import shutil
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

DATA_DIR = os.environ.get("PROJEKTLISTE_DATA", "/var/lib/projektliste")
APP_DIR = os.environ.get("PROJEKTLISTE_APP", "/opt/projektliste/app")
PORT = int(os.environ.get("PROJEKTLISTE_PORT", "8080"))
LISTE = os.path.join(DATA_DIR, "liste.json")
SICHERUNGEN = os.path.join(DATA_DIR, "sicherungen")
MAX_GROESSE = 20 * 1024 * 1024
SPERRE = threading.Lock()
GEAENDERT = threading.Condition()      # weckt wartende Geräte, sobald sich die Liste ändert
FEHLVERSUCHE = {}                       # Absender -> Zeitpunkte falscher Schlüssel (Bremse gegen Raten)


def schluessel():
    pfad = os.path.join(DATA_DIR, "schluessel.txt")
    if not os.path.exists(pfad):
        os.makedirs(DATA_DIR, exist_ok=True)
        with open(pfad, "w") as f:
            f.write(secrets.token_urlsafe(32))
        os.chmod(pfad, 0o600)
    with open(pfad) as f:
        return f.read().strip()


SCHLUESSEL = schluessel()


def leer():
    t = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    return {"schema": 1, "created": t, "updated": t, "settings": {"sharing": {"enabled": False, "members": []},
                                                                   "admin": ""}, "inbox": [], "projects": []}


def lesen():
    """-> (text, version)"""
    if not os.path.exists(LISTE):
        return json.dumps(leer(), ensure_ascii=False, indent=2), "leer"
    with open(LISTE, encoding="utf-8") as f:
        text = f.read()
    return text, hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def sichern():
    if not os.path.exists(LISTE):
        return
    os.makedirs(SICHERUNGEN, exist_ok=True)
    ziel = os.path.join(SICHERUNGEN, f"liste-{dt.date.today().isoformat()}.json")
    if not os.path.exists(ziel):
        shutil.copy2(LISTE, ziel)
        for alt in sorted(os.listdir(SICHERUNGEN))[:-60]:
            os.remove(os.path.join(SICHERUNGEN, alt))


def schreiben(doc):
    text = json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
    sichern()
    tmp = LISTE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, LISTE)
    neu = hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]
    with GEAENDERT:
        GEAENDERT.notify_all()
    return neu


class Handler(BaseHTTPRequestHandler):
    server_version = "Projektliste/1"

    def log_message(self, fmt, *args):          # kurz und ohne Schlüssel ins Journal
        print(f"{self.address_string()} {self.command} {urlparse(self.path).path} -> {args[1] if len(args) > 1 else ''}",
              flush=True)

    def _kopf(self, code, art="application/json; charset=utf-8", laenge=None):
        self.send_response(code)
        self.send_header("Content-Type", art)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Schluessel")
        self.send_header("Access-Control-Allow-Methods", "GET, PUT, OPTIONS")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if laenge is not None:
            self.send_header("Content-Length", str(laenge))
        self.end_headers()

    def _json(self, code, obj):
        daten = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self._kopf(code, laenge=len(daten))
        self.wfile.write(daten)

    def _erlaubt(self):
        a = self.headers.get("Authorization", "")
        if not a and self.headers.get("X-Schluessel"):
            # Ersatzweg: die Android-App (Capacitor) verliert den Authorization-Header manchmal
            a = "Bearer " + self.headers.get("X-Schluessel", "")
        if not a:
            # letzter Ersatzweg: ?k=<Schlüssel> (nur HTTPS; das Protokoll schreibt keine Query mit)
            from urllib.parse import parse_qs
            k = parse_qs(urlparse(self.path).query).get("k", [""])[0]
            if k:
                a = "Bearer " + k
        ok = a.startswith("Bearer ") and hmac.compare_digest(a[7:].strip(), SCHLUESSEL)
        wer = (self.headers.get("X-Forwarded-For", "") or self.client_address[0]).split(",")[0].strip()
        if ok:
            FEHLVERSUCHE.pop(wer, None)
        else:
            # Bremse: jeder weitere Fehlversuch (letzte 10 Min.) wartet länger – Raten wird sinnlos langsam,
            # aber niemand wird ausgesperrt
            t = time.time()
            liste = [x for x in FEHLVERSUCHE.get(wer, []) if t - x < 600] + [t]
            FEHLVERSUCHE[wer] = liste[-50:]
            if len(FEHLVERSUCHE) > 1000:
                FEHLVERSUCHE.clear()
            time.sleep(min(len(liste) * 0.25, 5))
        if not ok:
            # Fehlersuche ohne den Schlüssel zu verraten: was kam an?
            t = a[7:].strip() if a.startswith("Bearer ") else ""
            if not a:
                grund = "kein Authorization-Header"
            elif not t:
                grund = "Header ohne 'Bearer '"
            else:
                gleich = sum(x == y for x, y in zip(t, SCHLUESSEL))
                grund = f"Länge {len(t)}/{len(SCHLUESSEL)}, {gleich} Zeichen an gleicher Stelle"
                abw = [i for i, (x, y) in enumerate(zip(t, SCHLUESSEL)) if x != y][:3]
                if abw:
                    grund += f", erste Abweichung an Stelle {abw[0] + 1}" + (
                        " (nur Groß/Klein)" if t[abw[0]].lower() == SCHLUESSEL[abw[0]].lower() else "")
            print(f"401: {grund} – {self.headers.get('User-Agent', '?')[:60]}", flush=True)
            self._json(401, {"fehler": "Schlüssel fehlt oder falsch"})
        return ok

    def do_OPTIONS(self):
        self._kopf(204, laenge=0)

    def do_GET(self):
        pfad = urlparse(self.path).path
        if pfad == "/api/status":
            return self._json(200, {"ok": True})
        if pfad == "/api/liste":
            if not self._erlaubt():
                return
            with SPERRE:
                text, version = lesen()
            return self._json(200, {"doc": json.loads(text), "version": version})
        if pfad == "/api/warte":
            # Live-Kanal: antwortet, sobald sich die Liste ändert (spätestens nach 25 s)
            if not self._erlaubt():
                return
            from urllib.parse import parse_qs
            bekannt = parse_qs(urlparse(self.path).query).get("v", [""])[0]
            ende = time.time() + 25
            while True:
                with SPERRE:
                    version = lesen()[1]
                if version != bekannt or time.time() >= ende:
                    break
                with GEAENDERT:
                    GEAENDERT.wait(max(0.1, min(5, ende - time.time())))
            return self._json(200, {"version": version, "geaendert": version != bekannt})
        return self._datei(pfad)

    def do_PUT(self):
        if urlparse(self.path).path != "/api/liste":
            return self._json(404, {"fehler": "unbekannt"})
        if not self._erlaubt():
            return
        laenge = int(self.headers.get("Content-Length", 0))
        if laenge <= 0 or laenge > MAX_GROESSE:
            return self._json(413, {"fehler": "zu groß oder leer"})
        try:
            daten = json.loads(self.rfile.read(laenge).decode("utf-8"))
            doc = daten["doc"]
            if not isinstance(doc, dict) or not isinstance(doc.get("projects"), list):
                raise ValueError("kein gültiges Dokument")
        except (ValueError, KeyError) as x:
            return self._json(400, {"fehler": f"ungültig: {x}"})
        with SPERRE:
            text, aktuell = lesen()
            if daten.get("version") != aktuell:
                return self._json(409, {"fehler": "Konflikt – erst neu laden", "doc": json.loads(text),
                                        "version": aktuell})
            neu = schreiben(doc)
        return self._json(200, {"version": neu})

    def _datei(self, pfad):
        if pfad.endswith("/"):
            pfad += "index.html"
        basis = os.path.realpath(APP_DIR)
        ziel = os.path.realpath(os.path.join(basis, pfad.lstrip("/")))
        if not ziel.startswith(basis + os.sep) or not os.path.isfile(ziel) or "/." in pfad:
            return self._json(404, {"fehler": "nicht gefunden"})
        art = mimetypes.guess_type(ziel)[0] or "application/octet-stream"
        if ziel.endswith(".webmanifest"):
            art = "application/manifest+json"
        with open(ziel, "rb") as f:
            daten = f.read()
        self._kopf(200, art, len(daten))
        self.wfile.write(daten)


if __name__ == "__main__":
    os.makedirs(DATA_DIR, exist_ok=True)
    print(f"Projektliste-Server auf Port {PORT}, Daten in {DATA_DIR}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
