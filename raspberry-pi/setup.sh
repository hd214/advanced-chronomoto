#!/usr/bin/env bash
# Chronomoto kiosk — install or update on Raspberry Pi OS Lite.
#
#   curl -fsSL https://raw.githubusercontent.com/hd214/advanced-chronomoto/main/raspberry-pi/setup.sh | sudo bash
#
# Run the same command again to update. Settings live in /etc/chronomoto.conf and are kept.
#
# Options (environment variables, e.g.  ... | sudo SKIP_UPGRADE=1 bash):
#   KIOSK_USER=pi    user that runs the kiosk (default: the sudo user, else the first normal user)
#   SKIP_UPGRADE=1   skip the full system upgrade
#   BRANCH=main      GitHub branch to install
#
# GPL-3.0-or-later — Copyright (C) 2026 hd214

set -euo pipefail

REPO="hd214/advanced-chronomoto"
BRANCH="${BRANCH:-main}"
APP_DIR="/opt/advanced-chronomoto"
CONF="/etc/chronomoto.conf"
SERVICE="/etc/systemd/system/chronomoto-kiosk.service"

log() { echo "==> $*"; }

if [ "$(id -u)" -ne 0 ]; then
  echo "Run as root: sudo bash setup.sh" >&2
  exit 1
fi

KIOSK_USER="${KIOSK_USER:-${SUDO_USER:-}}"
if [ -z "$KIOSK_USER" ] || [ "$KIOSK_USER" = root ]; then
  KIOSK_USER="$(getent passwd 1000 | cut -d: -f1)"
fi
if ! id "$KIOSK_USER" >/dev/null 2>&1; then
  echo "User '$KIOSK_USER' not found. Set KIOSK_USER=yourname" >&2
  exit 1
fi
log "Kiosk user: $KIOSK_USER"

# ── Keep the system small ─────────────────────────────────────────────────────
log "Configuring apt: no recommended/suggested packages, no man-db rebuilds"
cat > /etc/apt/apt.conf.d/99chronomoto << 'EOF'
APT::Install-Recommends "false";
APT::Install-Suggests "false";
EOF
echo 'man-db man-db/auto-update boolean false' | debconf-set-selections

export DEBIAN_FRONTEND=noninteractive
APT="apt-get -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold"

log "Updating package lists"
apt-get update
if [ "${SKIP_UPGRADE:-0}" != 1 ]; then
  log "Upgrading the system (SKIP_UPGRADE=1 to skip)"
  $APT full-upgrade
fi

log "Installing cage + Chromium"
CHROMIUM_PKG=chromium
apt-cache show chromium >/dev/null 2>&1 || CHROMIUM_PKG=chromium-browser
$APT install cage "$CHROMIUM_PKG" fonts-dejavu-core curl ca-certificates
$APT autoremove --purge
apt-get clean

# ── App files ─────────────────────────────────────────────────────────────────
TMP="$(mktemp -d /opt/.advanced-chronomoto.XXXXXX)"
trap 'rm -rf "$TMP"' EXIT

SELF="${BASH_SOURCE[0]:-}"
SRC_DIR=""
[ -f "$SELF" ] && SRC_DIR="$(cd "$(dirname "$SELF")/.." && pwd)"
if [ -n "$SRC_DIR" ] && [ "$SRC_DIR" != "$APP_DIR" ] && [ -f "$SRC_DIR/split-view/index.html" ]; then
  log "Copying app from local checkout $SRC_DIR"
  tar -C "$SRC_DIR" --exclude=.git -cf - . | tar -C "$TMP" -xf -
else
  log "Downloading $REPO ($BRANCH)"
  curl -fsSL "https://github.com/$REPO/archive/refs/heads/$BRANCH.tar.gz" | tar -xz --strip-components=1 -C "$TMP"
fi

# Settings: keep the existing file; migrate the one from the old git-based install
if [ ! -f "$CONF" ]; then
  if [ -f "$APP_DIR/raspberry-pi/chronomoto.conf" ]; then
    log "Moving old settings to $CONF"
    cp "$APP_DIR/raspberry-pi/chronomoto.conf" "$CONF"
  else
    log "Creating $CONF"
    cp "$TMP/raspberry-pi/chronomoto.conf.example" "$CONF"
  fi
fi

log "Installing app to $APP_DIR"
chmod -R u=rwX,go=rX "$TMP"
chmod +x "$TMP/raspberry-pi/"*.sh
rm -rf "$APP_DIR"
mv "$TMP" "$APP_DIR"

# ── Kiosk service ─────────────────────────────────────────────────────────────
log "Installing chronomoto-kiosk.service"
sed -e "s|__KIOSK_USER__|$KIOSK_USER|g" -e "s|__APP_DIR__|$APP_DIR|g" \
  "$APP_DIR/raspberry-pi/chronomoto-kiosk.service" > "$SERVICE"
# Daily restart at 05:00
cp "$APP_DIR/raspberry-pi/chronomoto-kiosk-restart.service" \
   "$APP_DIR/raspberry-pi/chronomoto-kiosk-restart.timer" /etc/systemd/system/

# Leftovers of the old desktop-based kiosk
rm -f /etc/lightdm/lightdm.conf.d/99-chronomoto-kiosk.conf \
      /usr/local/bin/chronomoto-kiosk \
      /etc/default/chronomoto-kiosk

systemctl daemon-reload
systemctl set-default multi-user.target >/dev/null   # no desktop session needed
systemctl enable chronomoto-kiosk.service
systemctl enable --now chronomoto-kiosk-restart.timer
systemctl enable ssh >/dev/null 2>&1 || true

log ""
if systemctl is-active --quiet display-manager; then
  log "Done. A desktop is still running: reboot to switch to the kiosk (sudo reboot)."
else
  systemctl restart chronomoto-kiosk.service
  log "Done. The kiosk is running on the screen and starts automatically on boot."
fi
log "  Settings : sudo nano $CONF"
log "  Apply    : sudo systemctl restart chronomoto-kiosk"
log "  Logs     : journalctl -u chronomoto-kiosk -f"
log "  Update   : run this installer again"
log "Reboot once if the system upgrade installed a new kernel: sudo reboot"
