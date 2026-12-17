"""App „Projektliste“ für die Desktop-Zentrale: deine Projekte, offene Punkte und Fragen von Claude.

Daten: vom eigenen Projektliste-Server (oder als Ersatz aus dem GitHub-Repo über `gh`).
Einstellungen (Server, Schlüssel, App-Adresse) kommen aus ~/.claude/skills/projektliste/config.json – dieselbe
Datei, die auch Claude benutzt. Nur lesen; bearbeitet wird in der App (Doppelklick öffnet sie, Rechtsklick hat mehr).
"""
import base64
import json
import os
import subprocess
import threading
import time
import urllib.request
import webbrowser

from kern.einstellungen import log
from kern.stil import GRAU, GRUEN, ORANGE, ROT, TEXT, Karte

NAME = "Projektliste"
BESCHREIBUNG = "Deine Projekte mit offenen Punkten, Fragen und Plänen von Claude (aus der Projektliste-App)."
REIHENFOLGE = 20
KONFIG = os.path.join(os.path.expanduser("~"), ".claude", "skills", "projektliste", "config.json")
KEIN_FENSTER = 0x08000000

STANDARD = {"punkte": 3, "intervall": 120, "breite": 360, "leere": False}
FELDER = [
    {"schluessel": "punkte", "text": "Punkte pro Projekt", "art": "wahl",
     "werte": [(0, "keine (nur Projekte)"), (2, "2"), (3, "3"), (5, "5")],
     "hilfe": "Die wichtigsten offenen Punkte unter jedem Projekt: Fragen zuerst, dann nach Priorität."},
    {"schluessel": "breite", "text": "Breite", "art": "wahl", "werte": [(320, "schmal"), (360, "normal"), (440, "breit")]},
    {"schluessel": "intervall", "text": "Aktualisieren", "art": "wahl",
     "werte": [(60, "jede Minute"), (120, "alle 2 Minuten"), (300, "alle 5 Minuten"), (900, "alle 15 Minuten")]},
    {"schluessel": "leere", "text": "Projekte ohne offene Punkte anzeigen", "art": "haken"},
]

PAD, KOPF, KACHEL, ABST, P_ZEILE, I_ZEILE, FUSS, HINWEIS = 14, 30, 50, 8, 34, 22, 26, 30
LILA, VIOLETT = (129, 140, 248), (167, 139, 250)
PRIO_RANG = {"hoch": 0, "mittel": 1, "niedrig": 2}


def hexfarbe(h, ersatz=LILA):
    try:
        h = h.lstrip("#")
        return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
    except (ValueError, AttributeError, TypeError):
        return ersatz


def konfig():
    try:
        with open(KONFIG, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def lebend(x):
    return [i for i in (x or []) if not i.get("deleted")]


class Layout:
    def __init__(self, breite, hoehe, zeilen=None, leer=False):
        self.breite, self.hoehe, self.zeilen, self.leer = breite, hoehe, zeilen or [], leer


class App:
    def __init__(self, neu_zeichnen, e):
        self.melden, self.e = neu_zeichnen, e
        self.doc, self.ok_zeit, self.fehler = None, 0.0, ""
        self.halt, self.wecker = threading.Event(), threading.Event()

    # ------------------------------------------------------------ Daten
    def start(self):
        threading.Thread(target=self._schleife, daemon=True).start()

    def stop(self):
        self.halt.set()
        self.wecker.set()

    def einstellungen(self, e):
        alt, self.e = self.e.get("intervall"), e
        if alt != e.get("intervall"):
            self.wecker.set()

    def _holen(self):
        c = konfig()
        if c.get("server"):
            anfrage = urllib.request.Request(c["server"].rstrip("/") + "/api/liste",
                                             headers={"Authorization": "Bearer " + c.get("schluessel", "")})
            with urllib.request.urlopen(anfrage, timeout=30) as r:
                return json.load(r)["doc"]
        if not c.get("owner"):
            raise RuntimeError("keine config.json")
        r = subprocess.run(["gh", "api", f"repos/{c['owner']}/{c.get('repo', 'projektliste-daten')}/contents/"
                            f"{c.get('path', 'liste.json')}"], capture_output=True, text=True, encoding="utf-8",
                           timeout=60, creationflags=KEIN_FENSTER)
        if r.returncode != 0:
            raise RuntimeError(r.stderr.strip()[:120] or "gh-Fehler")
        return json.loads(base64.b64decode(json.loads(r.stdout)["content"]).decode("utf-8"))

    def _schleife(self):
        while not self.halt.is_set():
            try:
                self.doc, self.ok_zeit, self.fehler = self._holen(), time.time(), ""
            except Exception as x:  # noqa: BLE001
                if self.fehler != str(x):
                    log(f"Projektliste: Daten nicht abrufbar: {x!r}")
                self.fehler = str(x)
            self.melden()
            self.wecker.wait(self.e.get("intervall", 120))
            self.wecker.clear()

    def auswertung(self):
        """-> (kacheln, zeilen) – zeilen: ("p", projekt, zaehler) oder ("i", eintrag)."""
        d = self.doc or {}
        alle_offen = fragen = plaene = 0
        zeilen = []
        projekte = sorted((p for p in lebend(d.get("projects")) if not p.get("archived")),
                          key=lambda p: (p.get("pos", 0), p.get("created", "")))
        for p in projekte:
            items = [i for s in lebend(p.get("sections")) for i in lebend(s.get("items"))
                     if i.get("status") != "erledigt"]
            z = {"offen": len(items), "frage": sum(i.get("status") == "frage" for i in items),
                 "plan": sum(i.get("status") == "plan" for i in items),
                 "arbeit": sum(i.get("status") == "in_arbeit" for i in items)}
            alle_offen += z["offen"]
            fragen += z["frage"]
            plaene += z["plan"]
            if not items and not self.e.get("leere"):
                continue
            zeilen.append(("p", p, z))
            wichtig = sorted(items, key=lambda i: (i.get("status") not in ("frage", "plan"),
                                                   PRIO_RANG.get(i.get("priority"), 1), i.get("created", "")))
            zeilen += [("i", i) for i in wichtig[:int(self.e.get("punkte", 3))]]
        inbox = sum(i.get("status") != "erledigt" for i in lebend(d.get("inbox")))
        return (alle_offen, fragen, plaene, inbox), zeilen

    # ------------------------------------------------------------ Form
    def varianten(self, e):
        b = int(e.get("breite", 360))
        if not self.doc:
            return [Layout(b, PAD + KOPF + 44 + PAD, leer=True)]
        (_, fragen, _, _), zeilen = self.auswertung()
        h = PAD + KOPF + KACHEL + ABST + sum(P_ZEILE if z[0] == "p" else I_ZEILE for z in zeilen) + FUSS + PAD
        if fragen:
            h += HINWEIS
        if not zeilen:
            h += 34
        return [Layout(b, h, zeilen)]

    def ziehen(self, e, breite, hoehe, kante):
        werte = [320, 360, 440]
        return {"breite": min(werte, key=lambda w: abs(w - breite))}

    def oeffnen(self, ziel=""):
        url = konfig().get("app_url")
        if url:
            webbrowser.open(url.split("#")[0] + ziel)

    def doppelklick(self):
        (_, fragen, _, _), _ = self.auswertung()
        self.oeffnen("#/fragen" if fragen else "")

    def menue(self):
        c = konfig()
        m = [("Jetzt aktualisieren", self.wecker.set)]
        if c.get("app_url"):
            m += [("Projektliste-App öffnen", lambda: self.oeffnen("")),
                  ("Neue Idee in die Inbox", lambda: self.oeffnen("#/inbox")),
                  ("Fragen von Claude beantworten", lambda: self.oeffnen("#/fragen"))]
        if c.get("owner") and not c.get("server"):
            m.append(("Daten auf GitHub ansehen",
                      lambda: webbrowser.open(f"https://github.com/{c['owner']}/{c.get('repo', 'projektliste-daten')}")))
        return m

    # ------------------------------------------------------------ Zeichnen
    def bild(self, v, s, hg):
        k = Karte(v.breite, v.hoehe, s, hg)
        W = v.breite
        frisch = self.doc is not None and time.time() - self.ok_zeit < 3 * self.e.get("intervall", 120) + 30
        # Kopf: Symbol (Liste mit Haken) + Name + Stand
        y = PAD + KOPF / 2
        k.kasten(PAD, y - 9, PAD + 18, y + 9, radius=5, farbe=LILA)
        k.linie([(PAD + 4, y - 3), (PAD + 6, y - 1), (PAD + 9, y - 5)], farbe=(18, 22, 29), dicke=1.6)
        k.linie([(PAD + 4, y + 4), (PAD + 6, y + 6), (PAD + 9, y + 2)], farbe=(18, 22, 29), dicke=1.6)
        k.linie([(PAD + 11, y - 3), (PAD + 15, y - 3)], farbe=(18, 22, 29), dicke=1.6)
        k.linie([(PAD + 11, y + 4), (PAD + 15, y + 4)], farbe=(18, 22, 29), dicke=1.6)
        k.text(PAD + 26, y, NAME, 16, fett=True)
        if self.doc:
            w = k.text(W - PAD, y, time.strftime("%H:%M", time.localtime(self.ok_zeit)), 11.5,
                       farbe=GRAU if frisch else ORANGE, anker="rm")
            k.punkt(W - PAD - w - 8, y, 3.5, farbe=GRUEN if frisch else ORANGE)
        if v.leer:
            k.text(W / 2, PAD + KOPF + 22, "Lade Liste …" if not self.fehler else
                   ("Einrichten: config.json fehlt" if "config" in self.fehler else "Daten gerade nicht erreichbar"),
                   11, farbe=ORANGE, anker="mm", max_breite=W - 2 * PAD)
            return k.fertig()
        # Kacheln
        (offen, fragen, plaene, inbox), _ = self.auswertung()
        y0 = PAD + KOPF
        kw = (W - 2 * PAD - 3 * 6) / 4
        for i, (wert, name, farbe) in enumerate([(offen, "offen", TEXT),
                                                 (fragen, "Fragen", ORANGE if fragen else TEXT),
                                                 (plaene, "Pläne", VIOLETT if plaene else TEXT),
                                                 (inbox, "Inbox", TEXT)]):
            x = PAD + i * (kw + 6)
            k.kasten(x, y0, x + kw, y0 + KACHEL - 6)
            k.text(x + 9, y0 + 15, str(wert), 16, fett=True, farbe=farbe, max_breite=kw - 12)
            k.text(x + 9, y0 + 33, name, 10, farbe=GRAU, max_breite=kw - 12)
        # Projekte und Punkte
        y = y0 + KACHEL + ABST
        if fragen:
            k.kasten(PAD, y, W - PAD, y + HINWEIS - 6, radius=9, farbe=(245, 158, 11, 40))
            k.text(PAD + 10, y + (HINWEIS - 6) / 2, f"{fragen} {'Frage wartet' if fragen == 1 else 'Fragen warten'} auf dich – Doppelklick",
                   11, fett=True, farbe=ORANGE, max_breite=W - 2 * PAD - 20)
            y += HINWEIS
        if not v.zeilen:
            hat_projekte = bool(lebend((self.doc or {}).get("projects")))
            m = y + 17
            if offen == 0 and hat_projekte:
                k.punkt(W / 2 - 52, m, 7, farbe=GRUEN)
                k.linie([(W / 2 - 55, m), (W / 2 - 53, m + 2.5), (W / 2 - 49, m - 2.5)], farbe=(18, 22, 29), dicke=1.6)
                k.text(W / 2 - 40, m, "Alles erledigt", 11.5, farbe=GRAU)
            else:
                k.text(W / 2, m, "Noch keine Projekte – Doppelklick öffnet die App", 11, farbe=GRAU, anker="mm",
                       max_breite=W - 2 * PAD)
            y += 34
        erste = True
        for z in v.zeilen:
            if z[0] == "p":
                _, p, c = z
                if not erste:
                    k.linie([(PAD, y + 1), (W - PAD, y + 1)])
                erste = False
                m = y + P_ZEILE / 2 + 2
                k.punkt(PAD + 6, m, 5, farbe=hexfarbe(p.get("color")))
                x = PAD + 20 + k.text(PAD + 20, m, p.get("name", "?"), 13, fett=True, max_breite=W - 2 * PAD - 120) + 8
                if p.get("auto"):
                    k.text(x, m, "Auto", 10, fett=True, farbe=GRUEN)
                rechts = W - PAD
                for wert, farbe, txt in ((c["frage"], ORANGE, "?"), (c["plan"], VIOLETT, "Plan"), (c["arbeit"], LILA, "läuft")):
                    if wert:
                        rechts -= k.text(rechts, m, f"{wert} {txt}", 10.5, fett=True, farbe=farbe, anker="rm") + 10
                k.text(rechts, m, f"{c['offen']} offen", 10.5, farbe=GRAU, anker="rm")
                y += P_ZEILE
            else:
                it = z[1]
                m = y + I_ZEILE / 2
                st = it.get("status")
                farbe = {"frage": ORANGE, "plan": VIOLETT, "in_arbeit": LILA}.get(st)
                prio = {"hoch": ROT, "mittel": ORANGE}.get(it.get("priority"))
                k.punkt(PAD + 26, m, 4, farbe=farbe)
                if prio:
                    k.linie([(PAD + 17, m - 5), (PAD + 17, m + 5)], farbe=prio, dicke=2)
                vor = {"frage": "Frage: ", "plan": "Plan: ", "in_arbeit": "läuft: "}.get(st, "")
                k.text(PAD + 38, m, vor + it.get("title", ""), 11.5, farbe=TEXT if not vor else farbe,
                       max_breite=W - PAD - 38 - PAD)
                y += I_ZEILE
        # Fuß
        m = y + FUSS / 2 + 2
        k.text(PAD, m, "! " + self.fehler[:60] if self.fehler else "Doppelklick öffnet die App · Rechtsklick: mehr", 10.5,
               farbe=ORANGE if self.fehler else GRAU, max_breite=W - 2 * PAD)
        return k.fertig()
