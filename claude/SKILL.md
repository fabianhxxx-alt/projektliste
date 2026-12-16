---
name: projektliste
description: Projektliste des Nutzers (Ideen, To-dos und Bugs pro Projekt, gepflegt am Handy in der Projektliste-App, gespeichert im privaten GitHub-Repo projektliste-daten). Benutzen, wenn er sagt „schau in meine Liste“, „Projektliste“, „was steht bei <Projekt> an“, „arbeite die Punkte ab“, „hak das ab“, „schreib das auf meine Liste“, oder wenn eine geplante Aufgabe neue Punkte automatisch bearbeiten soll.
---

# Projektliste

Der Nutzer sammelt unterwegs in der Handy-App (PWA auf GitHub Pages) Ideen und Aufgaben, sortiert nach Projekten und
Abschnitten. Die Daten liegen als JSON in seinem privaten GitHub-Repo. Du liest und schreibst sie **nur** über das
Skript neben dieser Datei – nie die JSON-Datei von Hand bearbeiten (das Skript führt Konflikte mit dem Handy sauber
zusammen).

```
python ~/.claude/skills/projektliste/projektliste.py <befehl> …
```

| Befehl | Wofür |
|---|---|
| `projekte` | Überblick: alle Projekte, Zähler, Modus, Ordner |
| `zeige <projekt> [--alle]` | Offene Punkte eines Projekts (Name reicht, auch ein Teil davon; `inbox` für die Inbox) |
| `arbeit [--projekt P] [--auto]` | Was jetzt zu tun ist, mit Aktion pro Punkt |
| `eintrag <id>` | Alle Details eines Punkts inkl. Verlauf (Antworten des Nutzers stehen im Verlauf!) |
| `status <id> in_arbeit` | Bevor du anfängst |
| `status <id> erledigt --notiz "…"` | Abhaken mit kurzer Notiz, was du gemacht hast |
| `notiz <id> "…"` | Zwischenstand in den Verlauf |
| `plan <id> "…"` | Plan schreiben → Status „Plan wartet auf OK“ |
| `frage <id> "…"` | Rückfrage an den Nutzer → erscheint in der App unter „Claude wartet auf dich“ |
| `neu <projekt> <abschnitt> "<titel>" [--beschreibung …] [--prio hoch]` | Punkt anlegen (Abschnitt wird bei Bedarf erstellt) |
| `projekt-neu "<name>" [--ordner PFAD] [--modus plan] [--auto]` | Projekt anlegen |

## Ablauf, wenn der Nutzer sagt „schau in meine Liste bei <Projekt>“

1. `zeige <projekt>` und `arbeit --projekt <projekt>` ausführen. Kurz zusammenfassen, was ansteht.
2. Arbeitsordner: das Feld **Ordner** des Projekts. Ist keins gesetzt und es geht um Code, frag nach dem Ordner
   (oder nimm den aktuellen Projektordner, wenn eindeutig) und trag ihn nicht selbst ins Projekt ein, außer er sagt es.
3. Pro Punkt je nach Aktion aus `arbeit`:
   - **umsetzen** (Modus *selbststaendig* oder Status *freigegeben*): `status <id> in_arbeit` → umsetzen →
     `status <id> erledigt --notiz "<1–3 Sätze: was geändert, welche Dateien, wie getestet>"`.
   - **plan schreiben** (Modus *plan*): kurzen, konkreten Plan mit `plan <id> "…"` eintragen, **nicht** umsetzen.
     Der Nutzer gibt ihn in der App frei; dann wird der Punkt „freigegeben“.
   - **weitermachen**: war schon in Arbeit – Verlauf lesen (`eintrag <id>`) und fortsetzen.
4. Unklar, was gemeint ist, oder eine Entscheidung, die der Nutzer treffen muss? → `frage <id> "…"` (eine klare Frage,
   gern mit Vorschlag) und mit dem nächsten Punkt weitermachen. Hat ein Punkt im Verlauf „Antwort: …“, ist die Frage
   beantwortet – danach richten.
5. Am Ende: kurze Übersicht im Chat (erledigt / Pläne / Fragen).

Der Nutzer hat gesagt: Verbesserungen, die dir einfallen, darfst du einfach als neuen Punkt eintragen
(`neu <projekt> Ideen "…" --beschreibung "…"`), mit „Vorschlag von Claude:“ am Anfang der Beschreibung.

## Automatischer Lauf (geplante Aufgabe)

Wenn du von der geplanten Aufgabe „Projektliste automatisch“ gestartet wirst:

1. `arbeit --auto` – nur Projekte mit eingeschaltetem Auto-Schalter. „Nichts zu tun.“ → sofort fertig, nichts weiter.
2. Pro Projekt nur im eingetragenen **Ordner** arbeiten. Fehlt der Ordner bei einer Code-Aufgabe → `frage` stellen.
3. Wie oben abarbeiten. Keine Aktionen nach außen ohne ausdrücklichen Punkt dafür (nichts pushen, veröffentlichen,
   versenden, löschen). Committen lokal ist ok, wenn der Punkt das verlangt oder das Projekt so arbeitet.
4. Hast du eine `frage` gestellt oder einen `plan` geschrieben, schick dem Nutzer eine Push-Nachricht aufs Handy
   (Tool `PushNotification`, über ToolSearch laden), z. B. „Projektliste: 1 Frage zu Fitness-App“.
5. Halte dich kurz: höchstens etwa 5 Punkte pro Lauf, Rest beim nächsten Mal.

## Etwas auf die Liste schreiben

„Schreib auf meine Liste: …“ → passendes Projekt suchen (`projekte`), sonst `neu inbox - "…"`.
