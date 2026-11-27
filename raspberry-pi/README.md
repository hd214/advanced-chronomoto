# Raspberry Pi Kiosk

Turns a Raspberry Pi into a fullscreen Chronomoto display: live timing (top left), a large clock (top right) and the results archive (bottom). It starts automatically on boot. Settings are changed over SSH.

The Pi runs **Raspberry Pi OS Lite** with only what the kiosk needs. That's `cage`, a minimal Wayland kiosk compositor, plus Chromium. There's no desktop, display manager or X11, so downloads and upgrades stay small and fast.

## Install

1. **Flash the SD card** with [Raspberry Pi Imager](https://www.raspberrypi.com/software/):
   - Choose **Raspberry Pi OS Lite (64-bit)**.
   - In **OS customisation**, set a hostname (e.g. `chronomoto`), a user and password, and Wi-Fi.
   - On the **Services** tab, enable **SSH**.
2. **Boot the Pi** with the screen connected, then log in from your computer:
   ```bash
   ssh <user>@chronomoto.local
   ```
3. **Run the installer.** It upgrades the system, installs cage + Chromium and starts the kiosk:
   ```bash
   curl -fsSL https://raw.githubusercontent.com/hd214/advanced-chronomoto/main/raspberry-pi/setup.sh | sudo bash
   ```

The kiosk appears on the screen and starts again after every reboot.

## Hardware

Any 64-bit Raspberry Pi works. These are the recommended boards:

| Board | RAM | Suitability |
|-------|-----|-------------|
| **Raspberry Pi 4** | 2 GB or more | **Recommended minimum**: smooth at 1080p |
| Raspberry Pi 5 | 2 GB or more | Fastest; best for 4K screens |
| Raspberry Pi 3 B / 3 B+ | 1 GB | Works; slower page loads |
| Raspberry Pi Zero 2 W | 512 MB | Lowest; Chromium is tight on memory, 1080p only |

Pi 1, Pi 2 and the original Zero are not supported (32-bit only, too slow for Chromium).

Also needed:
- A microSD card of 8 GB or more (16 GB recommended).
- The official power supply.
- An HDMI screen.
- Network access to live.chronomoto.com.

## Settings

All settings are in `/etc/chronomoto.conf`:

```bash
sudo nano /etc/chronomoto.conf
sudo systemctl restart chronomoto-kiosk
```

| Variable | Default | Description |
|----------|---------|-------------|
| `ROTATION` | `0` | Rotate the picture clockwise: `0`, `90`, `180`, `270`. With `90`/`270` (portrait) the clock becomes a strip above the live timing |
| `TOP_URL` | `https://live.chronomoto.com/channel1/` | Live timing page (a path like `mx/` also works) |
| `TOP_URL_FALLBACK` | `https://live.chronomoto.com/channel2/` | Shown when the page above has "no active event" for 30 s; alternates until one is live. Empty = off |
| `HIGHLIGHT_NO` | `214` | Rider number highlighted in the live table (empty = off) |
| `ENABLE_ARCHIVE` | `1` | Results archive panel (`0` = live timing only) |
| `BOTTOM_URL` | `https://live.chronomoto.com/archive` | Archive page |
| `FILTER_TEXT` | *(empty)* | Only archive races whose title contains this text |
| `DEFAULT_SPLIT` | `60` | Live panel height in % |
| `CLOCK_ENABLED` | `1` | Clock column (`0` = live timing uses the full width) |
| `CLOCK_STYLE` | `analog` | `analog` or `digital` (seven-segment) |
| `CLOCK_WIDTH` | `15` | Clock size in %: column width (landscape) or strip height (portrait) |
| `CLOCK_IMAGE` | `logo-214.jpg` | Image below the analog clock: a file in `split-view/`, an absolute path (e.g. `/home/pi/logo.png`) or a URL. Empty = none |
| `CLOCK_IMAGE_FILTER` | `"invert(1)"` | CSS filter for the image; `none` keeps its colors |
| `CLOCK_COLOR_BG` | `"#111318"` | Clock background |
| `CLOCK_COLOR_FACE` | `"#ffffff"` | 5-minute marks |
| `CLOCK_COLOR_HOUR` | `"#ffffff"` | Hour hand / hour digits |
| `CLOCK_COLOR_MINUTE` | `"#e8ff00"` | Minute hand / minute digits |
| `CLOCK_COLOR_SECOND` | `"#ff4d00"` | Second hand / second digits |

Keep the quotes around values containing `#`, spaces or parentheses. Delete a line to use its default.

## Update

Run the installer again. Your settings in `/etc/chronomoto.conf` are kept:

```bash
curl -fsSL https://raw.githubusercontent.com/hd214/advanced-chronomoto/main/raspberry-pi/setup.sh | sudo bash
```

Add `SKIP_UPGRADE=1` after `sudo` to update only the kiosk, not the system packages.

Installer options:
- `KIOSK_USER`: the user that runs the kiosk. Defaults to the sudo user.
- `BRANCH`: the GitHub branch to install. Defaults to `main`.

## Service commands

```bash
sudo systemctl restart chronomoto-kiosk   # apply settings / restart
sudo systemctl stop chronomoto-kiosk      # stop (the login prompt returns on the screen)
systemctl status chronomoto-kiosk         # status
journalctl -u chronomoto-kiosk -f         # logs
systemctl list-timers chronomoto-kiosk-restart.timer   # next daily restart
```

## How it works

- `setup.sh` sets up the system and the app:
  - Configures apt to skip recommended packages and man-db rebuilds.
  - Installs `cage`, `chromium` and `fonts-dejavu-core`.
  - Puts the app in `/opt/advanced-chronomoto`. It's a GitHub tarball, so no git is needed.
  - Creates `/etc/chronomoto.conf` and enables `chronomoto-kiosk.service`.
- The service takes over **tty1** with a normal login session for the kiosk user, so no autologin or desktop is needed.
- It runs `kiosk.sh`, which does three things:
  - Waits for the network.
  - Turns the settings into URL parameters for `split-view/index.html`.
  - Starts Chromium in kiosk mode inside cage, with the `userscripts/` folder loaded as an extension (row highlighter and archiver).
- Saved races are kept in Chromium's local storage on the Pi. Only the newest 100 are kept; older ones are dropped automatically.
- The kiosk restarts every day at **05:00** (the Pi's time zone, set in Raspberry Pi Imager) to keep Chromium's memory in check. The screen is blank for about 10 seconds; settings and saved races are kept. To change the time, edit `OnCalendar=` with `sudo systemctl edit --full chronomoto-kiosk-restart.timer`; to turn it off, run `sudo systemctl disable --now chronomoto-kiosk-restart.timer`.

## Troubleshooting

- **Black screen or login prompt:** run `journalctl -u chronomoto-kiosk -b`, then `sudo systemctl restart chronomoto-kiosk`.
- **"There's no active event now":** no race is live on `TOP_URL` or `TOP_URL_FALLBACK`. The kiosk keeps checking both.
- **Coming from the old desktop-based kiosk:** a fresh Lite image is recommended. The installer also works on an existing install:
  - It migrates `raspberry-pi/chronomoto.conf` and removes the old LightDM tweaks.
  - It switches the boot target away from the desktop. Reboot afterwards.

## License

GPL-3.0-or-later — see [LICENSE](../LICENSE).
