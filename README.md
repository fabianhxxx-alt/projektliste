# Projektliste

Ideen, To-dos und Bugs pro Projekt – am Handy festhalten, zu Hause von Claude abarbeiten lassen.

- **App** (dieses Repo, GitHub Pages): installierbare Web-App (PWA). Am Handy öffnen → „Zum Startbildschirm“.
- **Daten**: privates Repo `projektliste-daten`, Datei `liste.json`. Die App schreibt per Token, Claude per `gh`.
- **Claude**: Skill `projektliste` (Ordner `claude/` → `~/.claude/skills/projektliste/`).
- **Desktop**: App für die Desktop-Zentrale (`desktop/projektliste.py` → `desktop-zentrale/apps/`).

## Am Handy installieren

1. `https://<github-name>.github.io/projektliste/` öffnen.
2. Android/Chrome: Menü ⋮ → **App installieren**. iPhone/Safari: Teilen → **Zum Home-Bildschirm**.
3. In der App: ⚙ → GitHub-Verbindung → Token eintragen (Anleitung steht dort).

## Wie Claude arbeitet

Pro Projekt einstellbar:

- **Selbstständig**: Claude setzt Punkte um und hakt sie ab, mit einer Notiz, was gemacht wurde.
- **Erst Plan**: Claude schreibt einen Plan, du gibst ihn in der App frei.
- **Auto-Schalter**: eine geplante Aufgabe in der Claude-App prüft regelmäßig auf neue Punkte.

Rückfragen erscheinen in der App unter „Claude wartet auf dich“.

## Datenformat (`liste.json`)

```
{ schema, updated, settings: { sharing: { enabled, members[] }, admin },
  inbox: [Eintrag],
  projects: [{ id, name, description, folder, repo, color, mode: selbststaendig|plan, auto, archived, pos,
               sections: [{ id, name, pos, items: [Eintrag] }] }] }
Eintrag = { id, title, description, notes, status: offen|plan|freigegeben|in_arbeit|frage|erledigt,
            priority: hoch|mittel|niedrig, created, updated, createdBy, doneAt, question, log: [{id, at, by, text}] }
```

Jedes Objekt hat `updated`. Beim Speichern wird mit dem Stand auf GitHub zusammengeführt (neuere Änderung gewinnt
pro Objekt); gelöscht wird mit `deleted: true` (nach 30 Tagen aufgeräumt).

## Neue Version veröffentlichen

1. In `app.js` die Zeile `const VERSION = '…'` erhöhen (z. B. 1.0.0 → 1.1.0).
2. In `version.json` dieselbe Version, das Datum und die Liste `neu` (was sich geändert hat) eintragen.
3. Committen und pushen. Die App zeigt beim nächsten Öffnen (oder spätestens nach 30 Minuten) das
   Update-Fenster; nach „Jetzt aktualisieren“ erscheint „Was ist neu“. Daten bleiben erhalten.

## Android-App (APK)

Bei jeder neuen Version baut GitHub Actions eine APK (`.github/workflows/android.yml`, Capacitor-Hülle um die
Web-App) und legt sie unter **Releases** ab: https://github.com/fabianhxxx-alt/projektliste/releases/latest
Die App lädt die Oberfläche von GitHub Pages – Inhalts-Updates kommen also ohne neue APK über das Update-Fenster.
Signiert wird mit dem Schlüssel aus den Repo-Secrets `ANDROID_KEYSTORE` / `ANDROID_KEYSTORE_PASSWORD`
(fehlen sie, entsteht eine Test-signierte APK).

## Eigener Server (Proxmox + Tailscale)

Statt GitHub können die Daten auf einem eigenen Server liegen (`server/projektliste_server.py`, nur Python).

1. Debian-12-Container anlegen (unprivilegiert, mit `/dev/net/tun` für Tailscale), dann darin:
   `apt-get install -y curl && curl -fsSL https://raw.githubusercontent.com/fabianhxxx-alt/projektliste/main/server/installieren.sh | sh`
2. Tailscale: `curl -fsSL https://tailscale.com/install.sh | sh`, `tailscale up --hostname=projektliste`,
   dann `tailscale serve --bg 8080` → App-Adresse `https://projektliste.<tailnet>.ts.net`.
3. Schlüssel: `/var/lib/projektliste/schluessel.txt` → in der App unter ⚙ → Speicherort → Eigener Server.
4. Claude/Widget: `~/.claude/skills/projektliste/config.json` mit `"server"` und `"schluessel"`.

Sicherungen: täglich in `/var/lib/projektliste/sicherungen/` (60 Tage). Updates: nachts automatisch aus GitHub.
