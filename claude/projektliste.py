#!/usr/bin/env python3
"""Projektliste – Werkzeug für Claude (und dich) am PC.

Liest und schreibt dieselbe JSON-Datei im privaten GitHub-Daten-Repo wie die Handy-App.
Nutzt die GitHub-CLI (`gh`), die schon angemeldet ist – kein eigener Token nötig.

Befehle (IDs stehen in eckigen Klammern in der Ausgabe):
  projekte                         alle Projekte mit Zählern
  zeige <projekt> [--alle]         offene Punkte eines Projekts (mit --alle auch erledigte)
  arbeit [--auto] [--projekt P]    was Claude jetzt tun soll (mit --auto nur Projekte mit Auto-Schalter)
  eintrag <id>                     alle Details eines Punkts
  status <id> <status> [--notiz T] Status setzen: offen|plan|freigegeben|in_arbeit|frage|erledigt
  notiz <id> <text>                Notiz in den Verlauf schreiben
  plan <id> <text>                 Plan in den Verlauf + Status „plan“ (wartet auf Freigabe)
  frage <id> <text>                Frage an dich stellen (Status „frage“)
  neu <projekt> <abschnitt> <titel> [--beschreibung T]   neuen Punkt anlegen
  projekt-neu <name> [--ordner PFAD] [--modus selbststaendig|plan] [--auto]
  loeschen <id>                    Punkt löschen (nur wenn ausdrücklich gewünscht)
  json                             ganze Datei ausgeben
Konfiguration: config.json neben diesem Skript:
  eigener Server: {"server": "http://<ip>:8080", "schluessel": "..."}
  oder GitHub:    {"owner": "...", "repo": "...", "path": "liste.json"}
"""
import argparse
import base64
import datetime as dt
import json
import os
import random
import string
import subprocess
import sys
import time
import urllib.error
import urllib.request

HIER = os.path.dirname(os.path.abspath(__file__))
STATUS = ["offen", "plan", "freigegeben", "in_arbeit", "frage", "erledigt"]
STATUS_TEXT = {"offen": "offen", "plan": "Plan wartet auf OK", "freigegeben": "freigegeben", "in_arbeit": "in Arbeit",
               "frage": "Frage an dich", "erledigt": "erledigt"}
PRIO_RANG = {"hoch": 0, "mittel": 1, "niedrig": 2}
ICH = "Claude"
KEIN_FENSTER = 0x08000000 if os.name == "nt" else 0   # CREATE_NO_WINDOW: kein schwarzes Fenster aus .pyw

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")


# ------------------------------------------------------------------ Konfiguration & GitHub
def konfig():
    pfad = os.path.join(HIER, "config.json")
    c = {}
    if os.path.exists(pfad):
        with open(pfad, encoding="utf-8") as f:
            c = json.load(f)
    c["owner"] = os.environ.get("PROJEKTLISTE_OWNER", c.get("owner", ""))
    c["repo"] = os.environ.get("PROJEKTLISTE_REPO", c.get("repo", "projektliste-daten"))
    c["path"] = c.get("path", "liste.json")
    if c.get("server"):
        return c
    if not c["owner"]:
        sys.exit(f"Keine Konfiguration: {pfad} mit owner/repo anlegen.")
    return c


def gh(args, eingabe=None):
    r = subprocess.run(["gh", "api", *args], input=eingabe, capture_output=True, text=True, encoding="utf-8",
                       creationflags=KEIN_FENSTER)
    return r.returncode, r.stdout, r.stderr


def server(c, methode="GET", daten=None):
    """Eigener Projektliste-Server. -> (status, json)"""
    anfrage = urllib.request.Request(c["server"].rstrip("/") + "/api/liste", method=methode,
                                     data=json.dumps(daten).encode("utf-8") if daten is not None else None,
                                     headers={"Authorization": "Bearer " + c.get("schluessel", ""),
                                              "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(anfrage, timeout=30) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as x:
        try:
            return x.code, json.load(x)
        except ValueError:
            return x.code, {}
    except OSError as x:
        sys.exit(f"Server nicht erreichbar ({c['server']}): {x}")


def lade(c=None):
    """-> (doc, sha). Fehlt die Datei, kommt ein leeres Dokument und sha None."""
    c = c or konfig()
    if c.get("server"):
        status, j = server(c)
        if status != 200:
            sys.exit(f"Server-Fehler {status}: {j.get('fehler', '')}")
        return j["doc"], j["version"]
    code, out, err = gh([f"repos/{c['owner']}/{c['repo']}/contents/{c['path']}", "-H", "Cache-Control: no-cache"])
    if code != 0:
        if "404" in err or "Not Found" in err:
            return leer(), None
        sys.exit("GitHub-Fehler beim Lesen: " + err.strip())
    j = json.loads(out)
    return json.loads(base64.b64decode(j["content"]).decode("utf-8")), j["sha"]


def schreibe(c, doc, sha, nachricht):
    if c.get("server"):
        status, j = server(c, "PUT", {"doc": doc, "version": sha})
        if status == 200:
            return True
        if status == 409:
            return False
        sys.exit(f"Server-Fehler beim Schreiben {status}: {j.get('fehler', '')}")
    body = {"message": nachricht,
            "content": base64.b64encode((json.dumps(doc, ensure_ascii=False, indent=2) + "\n").encode("utf-8")).decode()}
    if sha:
        body["sha"] = sha
    code, out, err = gh(["-X", "PUT", f"repos/{c['owner']}/{c['repo']}/contents/{c['path']}", "--input", "-"],
                        json.dumps(body))
    if code == 0:
        return True
    if "409" in err or "422" in err or "does not match" in err:
        return False                     # jemand war schneller -> neu laden und nochmal
    sys.exit("GitHub-Fehler beim Schreiben: " + err.strip())


def aendere(funktion, nachricht):
    """Lädt, wendet funktion(doc) an und speichert – bei Konflikt mit frischem Stand wiederholen."""
    c = konfig()
    for _ in range(5):
        doc, sha = lade(c)
        ergebnis = funktion(doc)
        if schreibe(c, doc, sha, nachricht):
            return ergebnis
        time.sleep(1.5)
    sys.exit("Konnte nicht speichern (zu viele gleichzeitige Änderungen).")


# ------------------------------------------------------------------ Daten-Hilfen
def jetzt():
    n = dt.datetime.now(dt.timezone.utc)
    return n.strftime("%Y-%m-%dT%H:%M:%S.") + f"{n.microsecond // 1000:03d}Z"


def uid():
    return format(int(time.time() * 1000), "x") + "".join(random.choices(string.ascii_lowercase + string.digits, k=6))


def leer():
    t = jetzt()
    return {"schema": 1, "created": t, "updated": t, "settings": {"sharing": {"enabled": False, "members": []},
                                                                   "admin": ""}, "inbox": [], "projects": []}


def lebend(liste):
    return [x for x in (liste or []) if not x.get("deleted")]


def projekte(doc, archiv=False):
    ps = sorted(lebend(doc.get("projects")), key=lambda p: (p.get("pos", 0), p.get("created", "")))
    return [p for p in ps if archiv or not p.get("archived")]


def finde_projekt(doc, name):
    ps = projekte(doc, archiv=True)
    n = name.strip().lower()
    for test in (lambda p: p["id"] == name, lambda p: p["name"].lower() == n, lambda p: n in p["name"].lower()):
        treffer = [p for p in ps if test(p)]
        if len(treffer) == 1:
            return treffer[0]
        if len(treffer) > 1:
            sys.exit("Mehrdeutig: " + ", ".join(p["name"] for p in treffer))
    sys.exit(f"Kein Projekt „{name}“. Vorhanden: " + ", ".join(p["name"] for p in ps))


def finde_eintrag(doc, iid):
    for it in doc.get("inbox", []):
        if it["id"] == iid and not it.get("deleted"):
            return it, None, None
    for p in doc.get("projects", []):
        for s in p.get("sections", []):
            for it in s.get("items", []):
                if it["id"] == iid and not it.get("deleted"):
                    return it, p, s
    sys.exit(f"Kein Eintrag mit ID {iid}")


def log(it, text, von=ICH):
    it.setdefault("log", []).append({"id": uid(), "at": jetzt(), "by": von, "text": text})


def beruehre(x):
    x["updated"] = jetzt()


def zeile(it, einrueck="  "):
    st = it.get("status", "offen")
    prio = {"hoch": "!!", "mittel": "! ", "niedrig": "  "}.get(it.get("priority"), "  ")
    haken = "[x]" if st == "erledigt" else "[ ]"
    s = f"{einrueck}{haken} {prio} {it['title']}  [{it['id']}]"
    if st not in ("offen", "erledigt"):
        s += f"  <{STATUS_TEXT.get(st, st)}>"
    if it.get("description"):
        s += f"\n{einrueck}       {it['description']}"
    if it.get("notes"):
        s += f"\n{einrueck}       Notizen: {it['notes']}"
    if it.get("question"):
        s += f"\n{einrueck}       Frage: {it['question']}"
    for l in (it.get("log") or [])[-2:]:
        s += f"\n{einrueck}       ↳ {l.get('by', '')}: {l['text']}".replace("\n", "\n" + einrueck + "         ")
    return s


def sortiere(items):
    return sorted(items, key=lambda i: (i.get("status") == "erledigt", PRIO_RANG.get(i.get("priority"), 1),
                                        i.get("created", "")))


# ------------------------------------------------------------------ Befehle
def cmd_projekte(a):
    doc, _ = lade()
    ps = projekte(doc, archiv=True)
    inbox = [i for i in lebend(doc.get("inbox")) if i.get("status") != "erledigt"]
    print(f"Inbox: {len(inbox)} offen")
    if not ps:
        print("Noch keine Projekte.")
    for p in ps:
        items = [i for s in lebend(p.get("sections")) for i in lebend(s.get("items"))]
        offen = sum(i.get("status") != "erledigt" for i in items)
        flags = [p.get("mode", "selbststaendig")] + (["auto"] if p.get("auto") else []) + \
            (["archiviert"] if p.get("archived") else [])
        print(f"- {p['name']}  [{p['id']}]  {offen} offen / {len(items) - offen} erledigt  ({', '.join(flags)})")
        if p.get("folder"):
            print(f"    Ordner: {p['folder']}")


def cmd_zeige(a):
    doc, _ = lade()
    if a.projekt.lower() == "inbox":
        print("Inbox")
        for it in sortiere(lebend(doc.get("inbox"))):
            if a.alle or it.get("status") != "erledigt":
                print(zeile(it))
        return
    p = finde_projekt(doc, a.projekt)
    print(f"{p['name']}  [{p['id']}]")
    print(f"Modus: {p.get('mode', 'selbststaendig')}  Auto: {'ja' if p.get('auto') else 'nein'}")
    for k, t in (("description", "Beschreibung"), ("folder", "Ordner"), ("repo", "Repo")):
        if p.get(k):
            print(f"{t}: {p[k]}")
    for s in sorted(lebend(p.get("sections")), key=lambda s: s.get("pos", 0)):
        items = [i for i in sortiere(lebend(s.get("items"))) if a.alle or i.get("status") != "erledigt"]
        print(f"\n## {s['name']}  [{s['id']}]")
        for it in items:
            print(zeile(it))
        if not items:
            print("  (nichts offen)")


def arbeitsliste(doc, nur_auto=False, projekt=None):
    """Punkte, die Claude jetzt anfassen soll, je mit Aktion."""
    raus = []
    for p in projekte(doc):
        if projekt and p["id"] != projekt["id"]:
            continue
        if nur_auto and not p.get("auto"):
            continue
        modus = p.get("mode", "selbststaendig")
        for s in sorted(lebend(p.get("sections")), key=lambda s: s.get("pos", 0)):
            for it in sortiere(lebend(s.get("items"))):
                st = it.get("status", "offen")
                if st == "freigegeben" or (st == "offen" and modus == "selbststaendig"):
                    aktion = "umsetzen"
                elif st == "offen" and modus == "plan":
                    aktion = "plan schreiben"
                elif st == "in_arbeit":
                    aktion = "weitermachen (war in Arbeit)"
                else:
                    continue
                raus.append((p, s, it, aktion))
    return raus


def cmd_arbeit(a):
    doc, _ = lade()
    p = finde_projekt(doc, a.projekt) if a.projekt else None
    liste = arbeitsliste(doc, a.auto, p)
    if not liste:
        print("Nichts zu tun.")
        return
    zuletzt = None
    for p, s, it, aktion in liste:
        if p["id"] != zuletzt:
            zuletzt = p["id"]
            print(f"\n# {p['name']}  [{p['id']}]  Modus: {p.get('mode', 'selbststaendig')}"
                  + (f"  Ordner: {p['folder']}" if p.get("folder") else ""))
        print(f"-> {aktion}  ({s['name']})")
        print(zeile(it))


def cmd_eintrag(a):
    doc, _ = lade()
    it, p, s = finde_eintrag(doc, a.id)
    print(json.dumps({"projekt": p and p["name"], "ordner": p and p.get("folder"), "abschnitt": s and s["name"],
                      "eintrag": it}, ensure_ascii=False, indent=2))


def cmd_status(a):
    if a.status not in STATUS:
        sys.exit("Status muss einer sein von: " + ", ".join(STATUS))

    def f(doc):
        it, _, _ = finde_eintrag(doc, a.id)
        it["status"] = a.status
        if a.status == "erledigt":
            it["doneAt"] = jetzt()
        if a.status != "frage":
            it["question"] = ""
        if a.notiz:
            log(it, a.notiz)
        beruehre(it)
        return it["title"]
    print(f"✓ „{aendere(f, f'Claude: Status {a.status}')}“ -> {a.status}")


def cmd_notiz(a):
    def f(doc):
        it, _, _ = finde_eintrag(doc, a.id)
        log(it, a.text)
        beruehre(it)
        return it["title"]
    print(f"✓ Notiz an „{aendere(f, 'Claude: Notiz')}“")


def cmd_plan(a):
    def f(doc):
        it, _, _ = finde_eintrag(doc, a.id)
        log(it, "PLAN:\n" + a.text)
        it["status"] = "plan"
        beruehre(it)
        return it["title"]
    print(f"✓ Plan für „{aendere(f, 'Claude: Plan')}“ – wartet auf Freigabe")


def cmd_frage(a):
    def f(doc):
        it, _, _ = finde_eintrag(doc, a.id)
        it["status"] = "frage"
        it["question"] = a.text
        beruehre(it)
        return it["title"]
    print(f"✓ Frage zu „{aendere(f, 'Claude: Frage')}“ gestellt")


def cmd_neu(a):
    def f(doc):
        t = jetzt()
        it = {"id": uid(), "title": a.titel, "description": a.beschreibung or "", "notes": "", "status": "offen",
              "priority": a.prio, "created": t, "updated": t, "createdBy": ICH, "log": [], "question": "", "answer": ""}
        if a.projekt.lower() == "inbox":
            doc.setdefault("inbox", []).append(it)
            return it["id"]
        p = finde_projekt(doc, a.projekt)
        ss = lebend(p.get("sections"))
        s = next((x for x in ss if x["name"].lower() == a.abschnitt.lower()), None)
        if not s:
            s = {"id": uid(), "name": a.abschnitt, "pos": max([x.get("pos", 0) for x in ss] + [-1]) + 1,
                 "created": t, "updated": t, "items": []}
            p.setdefault("sections", []).append(s)
        s.setdefault("items", []).append(it)
        return it["id"]
    print(f"✓ angelegt [{aendere(f, 'Claude: neuer Punkt')}]")


def cmd_projekt_neu(a):
    def f(doc):
        t = jetzt()
        p = {"id": uid(), "name": a.name, "description": a.beschreibung or "", "folder": a.ordner or "", "repo": "",
             "color": "#4f46e5", "mode": a.modus, "auto": a.auto, "archived": False, "deleted": False,
             "created": t, "updated": t, "createdBy": ICH,
             "pos": max([x.get("pos", 0) for x in doc.get("projects", [])] + [0]) + 1,
             "sections": [{"id": uid(), "name": n, "pos": i, "created": t, "updated": t, "items": []}
                          for i, n in enumerate(a.abschnitte.split(","))]}
        doc.setdefault("projects", []).append(p)
        return p["id"]
    print(f"✓ Projekt angelegt [{aendere(f, 'Claude: neues Projekt')}]")


def cmd_loeschen(a):
    def f(doc):
        it, _, _ = finde_eintrag(doc, a.id)
        it["deleted"] = True
        beruehre(it)
        return it["title"]
    print(f"✓ „{aendere(f, 'Claude: Punkt gelöscht')}“ gelöscht")


def cmd_json(a):
    doc, _ = lade()
    print(json.dumps(doc, ensure_ascii=False, indent=2))


def main():
    ap = argparse.ArgumentParser(description="Projektliste für Claude")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("projekte").set_defaults(f=cmd_projekte)
    x = sub.add_parser("zeige"); x.add_argument("projekt"); x.add_argument("--alle", action="store_true"); x.set_defaults(f=cmd_zeige)
    x = sub.add_parser("arbeit"); x.add_argument("--auto", action="store_true"); x.add_argument("--projekt"); x.set_defaults(f=cmd_arbeit)
    x = sub.add_parser("eintrag"); x.add_argument("id"); x.set_defaults(f=cmd_eintrag)
    x = sub.add_parser("status"); x.add_argument("id"); x.add_argument("status"); x.add_argument("--notiz"); x.set_defaults(f=cmd_status)
    for n, fn in (("notiz", cmd_notiz), ("plan", cmd_plan), ("frage", cmd_frage)):
        x = sub.add_parser(n); x.add_argument("id"); x.add_argument("text"); x.set_defaults(f=fn)
    x = sub.add_parser("neu"); x.add_argument("projekt"); x.add_argument("abschnitt"); x.add_argument("titel")
    x.add_argument("--beschreibung"); x.add_argument("--prio", default="mittel", choices=list(PRIO_RANG)); x.set_defaults(f=cmd_neu)
    x = sub.add_parser("projekt-neu"); x.add_argument("name"); x.add_argument("--ordner"); x.add_argument("--beschreibung")
    x.add_argument("--modus", default="selbststaendig", choices=["selbststaendig", "plan"]); x.add_argument("--auto", action="store_true")
    x.add_argument("--abschnitte", default="Ideen,To-do,Bugs"); x.set_defaults(f=cmd_projekt_neu)
    x = sub.add_parser("loeschen"); x.add_argument("id"); x.set_defaults(f=cmd_loeschen)
    sub.add_parser("json").set_defaults(f=cmd_json)
    a = ap.parse_args()
    a.f(a)


if __name__ == "__main__":
    main()
