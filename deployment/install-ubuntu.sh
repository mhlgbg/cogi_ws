#!/usr/bin/env bash
set -Eeuo pipefail

SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOYMENT_ROOT="${DEPLOYMENT_ROOT:-/opt/cogi/deployment}"
DEPLOYMENT_USER="${DEPLOYMENT_USER:-${SUDO_USER:-root}}"

sudo mkdir -p "$DEPLOYMENT_ROOT"/{scripts,incoming,releases,backups,logs}
sudo install -m 0750 "$SOURCE_DIR/deploy-cogi.sh" "$DEPLOYMENT_ROOT/scripts/deploy-cogi.sh"
sudo install -m 0750 "$SOURCE_DIR/rollback-cogi.sh" "$DEPLOYMENT_ROOT/scripts/rollback-cogi.sh"
sudo install -m 0640 "$SOURCE_DIR/compose.backend.release.override.yml" "$DEPLOYMENT_ROOT/scripts/compose.backend.release.override.yml"
sudo install -m 0640 "$SOURCE_DIR/compose.frontend.release.override.yml" "$DEPLOYMENT_ROOT/scripts/compose.frontend.release.override.yml"
if [[ ! -e /etc/cogi/deployment/deployment.env ]]; then
  sudo mkdir -p /etc/cogi/deployment
  sudo install -m 0600 "$SOURCE_DIR/production.env.example" /etc/cogi/deployment/deployment.env
fi
sudo chown -R root:root "$DEPLOYMENT_ROOT"
sudo chown "$DEPLOYMENT_USER:$(id -gn "$DEPLOYMENT_USER")" "$DEPLOYMENT_ROOT/incoming"
sudo chmod 0700 "$DEPLOYMENT_ROOT/incoming"
sudo chmod 0700 "$DEPLOYMENT_ROOT/backups" "$DEPLOYMENT_ROOT/logs"
echo "Installed. Review /etc/cogi/deployment/deployment.env before first deployment."
echo "Incoming uploads are writable by: $DEPLOYMENT_USER"
