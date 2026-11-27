#!/usr/bin/env bash
# Chronomoto kiosk launcher, started by chronomoto-kiosk.service on tty1.
# Reads /etc/chronomoto.conf, builds the split-view URL and runs Chromium
# fullscreen inside the cage Wayland kiosk compositor.
# GPL-3.0-or-later — Copyright (C) 2026 hd214

set -u

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
CONF="${CHRONOMOTO_CONF:-/etc/chronomoto.conf}"
# shellcheck disable=SC1090
[ -r "$CONF" ] && . "$CONF"

# Wait (up to 60 s) for DNS, so the live page doesn't open on an error page.
for _ in $(seq 30); do
  getent hosts live.chronomoto.com >/dev/null && break
  sleep 2
done

# Percent-encode everything except unreserved characters, byte by byte (UTF-8 safe)
urlencode() {
  local LC_ALL=C s="$1" out="" c i
  for ((i = 0; i < ${#s}; i++)); do
    c="${s:i:1}"
    case "$c" in
      [A-Za-z0-9._~/:-]) out+="$c" ;;
      *) out+="$(printf '%%%02X' "'$c")" ;;
    esac
  done
  printf '%s' "$out"
}

# Add a URL parameter from a conf variable; unset variables keep the page default.
query="kiosk=1"
param() { [ -n "${!2+set}" ] && query="$query&$1=$(urlencode "${!2}")"; return 0; }
param rotate           ROTATION
param top              TOP_URL
param fallback         TOP_URL_FALLBACK
param highlight        HIGHLIGHT_NO
param archive          ENABLE_ARCHIVE
param bottom           BOTTOM_URL
param filter           FILTER_TEXT
param split            DEFAULT_SPLIT
param clock            CLOCK_ENABLED
param clockStyle       CLOCK_STYLE
param clockWidth       CLOCK_WIDTH
param clockImage       CLOCK_IMAGE
param clockImageFilter CLOCK_IMAGE_FILTER
param clockBg          CLOCK_COLOR_BG
param clockFace        CLOCK_COLOR_FACE
param clockHour        CLOCK_COLOR_HOUR
param clockMinute      CLOCK_COLOR_MINUTE
param clockSecond      CLOCK_COLOR_SECOND
URL="file://$APP_DIR/split-view/index.html?$query"

CHROMIUM="$(command -v chromium || command -v chromium-browser)" || {
  echo "Chromium is not installed — run raspberry-pi/setup.sh" >&2
  exit 1
}

# After a power cut, don't show the "Restore pages?" bubble.
PREFS="$HOME/.config/chromium/Default/Preferences"
[ -f "$PREFS" ] && sed -i 's/"exited_cleanly":false/"exited_cleanly":true/; s/"exit_type":"[^"]*"/"exit_type":"Normal"/' "$PREFS"

echo "Opening $URL"
exec cage -- "$CHROMIUM" \
  --kiosk \
  --ozone-platform=wayland \
  --noerrdialogs \
  --disable-infobars \
  --no-first-run \
  --password-store=basic \
  --disable-session-crashed-bubble \
  --check-for-update-interval=31536000 \
  --hide-scrollbars \
  --disable-pinch \
  --overscroll-history-navigation=0 \
  --disable-features=TranslateUI,DisableLoadExtensionCommandLineSwitch \
  --load-extension="$APP_DIR/userscripts" \
  "$URL"
