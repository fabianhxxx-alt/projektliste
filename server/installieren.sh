#!/bin/sh
# Installiert den Projektliste-Server in einem Debian/Ubuntu-Container (als root ausführen).
#   apt-get install -y curl && curl -fsSL https://raw.githubusercontent.com/fabianhxxx-alt/projektliste/main/server/installieren.sh | sh
# Danach: Tailscale einrichten (siehe README) und den Schlüssel in App + Claude eintragen.
set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq python3 git curl ca-certificates > /dev/null

if [ -d /opt/projektliste/app/.git ]; then
  git -C /opt/projektliste/app pull -q
else
  mkdir -p /opt/projektliste
  git clone -q https://github.com/fabianhxxx-alt/projektliste.git /opt/projektliste/app
fi
install -m 755 /opt/projektliste/app/server/projektliste_server.py /opt/projektliste/projektliste_server.py

id projektliste > /dev/null 2>&1 || useradd -r -s /usr/sbin/nologin -d /var/lib/projektliste projektliste
mkdir -p /var/lib/projektliste
chown -R projektliste: /var/lib/projektliste
chmod 700 /var/lib/projektliste

cat > /etc/systemd/system/projektliste.service <<'EOF'
[Unit]
Description=Projektliste-Server
After=network-online.target
Wants=network-online.target

[Service]
User=projektliste
Environment=PROJEKTLISTE_APP=/opt/projektliste/app
ExecStart=/usr/bin/python3 /opt/projektliste/projektliste_server.py
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

# Jede Nacht: App-Dateien und Server aus GitHub aktualisieren (Daten bleiben unberührt)
cat > /etc/systemd/system/projektliste-update.service <<'EOF'
[Unit]
Description=Projektliste aktualisieren

[Service]
Type=oneshot
ExecStart=/bin/sh -c 'git -C /opt/projektliste/app pull -q && if ! cmp -s /opt/projektliste/app/server/projektliste_server.py /opt/projektliste/projektliste_server.py; then install -m 755 /opt/projektliste/app/server/projektliste_server.py /opt/projektliste/projektliste_server.py && systemctl restart projektliste; fi'
EOF
cat > /etc/systemd/system/projektliste-update.timer <<'EOF'
[Unit]
Description=Projektliste nachts aktualisieren

[Timer]
OnCalendar=*-*-* 04:00
Persistent=true

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable --now projektliste.service projektliste-update.timer > /dev/null
sleep 2
curl -fsS http://127.0.0.1:8080/api/status && echo
echo "Projektliste-Server läuft auf Port 8080."
