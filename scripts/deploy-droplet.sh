#!/usr/bin/env bash
# Deploy the dashboard and its command hub to the shared DigitalOcean droplet.
# The dashboard is served at http://<your-droplet-ip>/.
set -euo pipefail

HOST="${MARKETING_DASHBOARD_HOST:?set MARKETING_DASHBOARD_HOST=root@your.droplet.ip}"
DASHBOARD_DEST="${MARKETING_DASHBOARD_DEST:-/opt/marketing-engine-dashboard}"
ORCHESTRATOR_DEST="${MARKETING_ORCHESTRATOR_DEST:-/opt/marketing-orchestrator}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
ORCHESTRATOR_SOURCE="$(cd "$HERE/../Marketing-Orchestrator" && pwd)"

if [ -z "${DASHBOARD_USERNAME:-}" ] || [ -z "${DASHBOARD_PASSWORD:-}" ]; then
  echo "!! DASHBOARD_USERNAME/DASHBOARD_PASSWORD not set — the site will be PUBLIC (no login)." >&2
  echo "   Set both to require a username+password to view the dashboard." >&2
fi

# The credentials are interpolated into a command that runs through a REMOTE shell,
# so they get parsed twice. Wrapping them in plain single quotes was not enough: a
# password containing ' ended the quoted string early, and the droplet silently
# stored a mangled password while the browser kept asking for the real one. shq()
# escapes any embedded quote so the remote shell sees the value byte for byte.
shq() { printf "'%s'" "$(printf '%s' "${1:-}" | sed "s/'/'\\\\''/g")"; }
REMOTE_DASHBOARD_USERNAME="$(shq "${DASHBOARD_USERNAME:-}")"
REMOTE_DASHBOARD_PASSWORD="$(shq "${DASHBOARD_PASSWORD:-}")"

echo ">> deploying dashboard to $HOST:$DASHBOARD_DEST"
# node_modules is excluded on purpose: deps are installed on the droplet (Linux),
# not copied from here (macOS).
rsync -az --delete \
  --exclude '.git' \
  --exclude 'node_modules' \
  --exclude 'data/dashboard-data.local.json' \
  "$HERE/" "$HOST:$DASHBOARD_DEST/"

echo ">> deploying orchestrator to $HOST:$ORCHESTRATOR_DEST"
rsync -az --delete \
  --exclude '.git' \
  --exclude 'node_modules' \
  "$ORCHESTRATOR_SOURCE/" "$HOST:$ORCHESTRATOR_DEST/"

echo ">> installing dashboard dependencies on the droplet"
ssh "$HOST" "cd '$DASHBOARD_DEST' && npm install --omit=dev"

echo ">> restarting the existing PM2 dashboard process"
ssh "$HOST" "systemctl disable --now marketing-engine-dashboard.service 2>/dev/null || true; rm -f /etc/systemd/system/marketing-engine-dashboard.service; systemctl daemon-reload; cd '$DASHBOARD_DEST' && HOST=127.0.0.1 PORT=4173 MARKETING_ORCHESTRATOR_ROOT='$ORCHESTRATOR_DEST' MARKETING_ORCHESTRATOR_CONFIG='$ORCHESTRATOR_DEST/config/projects.droplet.json' DASHBOARD_USERNAME=$REMOTE_DASHBOARD_USERNAME DASHBOARD_PASSWORD=$REMOTE_DASHBOARD_PASSWORD pm2 restart marketing-engine-dashboard --update-env && pm2 save"

echo ">> deployed at http://${HOST#*@}/"
