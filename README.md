# Advanced Chronomoto

Tools for [live.chronomoto.com](https://live.chronomoto.com): row highlighting, automatic result archiving, and a live/archive/clock split view. Run them in a desktop browser or as a Raspberry Pi kiosk.

## What's included

| Tool | Type | What it does |
|------|------|--------------|
| **Row Highlighter** | Userscript | Highlights a rider row by number; click any No. cell to select |
| **Archiver** | Userscript | Saves final results when a race finishes; dashboard + CSV export at `/archive` |
| **Split View** | Web page | Live timing + clock (top) and archive (bottom) in one window |
| **Pi Kiosk** | Installer | Fullscreen split view on a Raspberry Pi (OS Lite), auto-starts on boot |

## Raspberry Pi kiosk

Use a Raspberry Pi 4 (2 GB) or newer; a Pi 3 or Zero 2 W also works, but slower. Flash **Raspberry Pi OS Lite (64-bit)** with SSH enabled, then run on the Pi:

```bash
curl -fsSL https://raw.githubusercontent.com/hd214/advanced-chronomoto/main/raspberry-pi/setup.sh | sudo bash
```

Settings, update and troubleshooting are in **[raspberry-pi/README.md](raspberry-pi/README.md)**.

## Desktop: quick install

1. Install a userscript manager:
   - **[Tampermonkey](https://www.tampermonkey.net/)**: Chrome, Edge, Firefox, Safari, Opera
   - **[Violentmonkey](https://violentmonkey.github.io/)**: Chrome, Firefox, Edge
2. Open the **[install page](https://hd214.github.io/advanced-chronomoto/install.html)** (or open `install.html` locally).
3. Click **Install with Tampermonkey** for each script and confirm.
4. Open **[Split View](https://hd214.github.io/advanced-chronomoto/split-view/index.html)**.

Alternatively, without a userscript manager, in Chrome/Edge:
1. Go to `chrome://extensions` and turn on developer mode.
2. Choose **Load unpacked** and select the `userscripts/` folder. This is how the Pi kiosk loads them.

### Manual install

In Tampermonkey (Dashboard → Utilities → Install from URL) or Violentmonkey (**+** → Install from URL), paste:

```
https://raw.githubusercontent.com/hd214/advanced-chronomoto/main/userscripts/chronomoto-highlight.user.js
https://raw.githubusercontent.com/hd214/advanced-chronomoto/main/userscripts/chronomoto-archiver.user.js
```

Both scripts have `@updateURL` headers, so the manager keeps them up to date.

## Customization

### Row Highlighter: default rider number

Edit the script (Tampermonkey → Dashboard → **Chronomoto – Row Highlighter** → Edit):

```js
// CONFIG — edit this line after install
const DEFAULT_NO = '';        // e.g. '214'
```

You can also type a number in the floating panel on the page, or click any No. cell in the results table.

### Archiver: category filter

```js
// CONFIG — edit this line after install
const FILTER_TEXT_DEFAULT = '';   // e.g. 'YT125 2T' — leave empty to save all races
```

Use the **Filter** button (bottom-right on live pages) to toggle filtering. By default it's off and every finished race is saved.

### Split View: URL parameters

All settings are URL parameters, so a configured view is just a bookmark. Examples:
- `split-view/index.html?top=mx/&highlight=214`
- `split-view/index.html?clockStyle=digital&archive=0`

| Parameter | Default | Description |
|-----------|---------|-------------|
| `top` | `channel1/` | Live timing URL, or a path on live.chronomoto.com |
| `fallback` | `channel2/` | Shown when `top` has "no active event" for 30 s; alternates until one is live. Empty = off |
| `highlight` | *(none)* | Rider number to highlight in the live frame (hides the highlighter panel) |
| `filter` | *(none)* | Archive only races whose title contains this text |
| `archive` | `1` | Archive panel (`0` = live timing only) |
| `bottom` | `archive` | Archive URL |
| `split` | `60` | Live panel height in % |
| `clock` | `1` | Clock column (`0` = off) |
| `clockStyle` | `analog` | `analog` or `digital` (seven-segment) |
| `clockWidth` | `15` | Clock size in %: column width, or strip height when rotated to portrait |
| `rotate` | `0` | Rotate the page clockwise: `0`, `90`, `180`, `270` (90/270 = portrait layout; drag-resizing is off when rotated) |
| `clockImage` | `logo-214.jpg` | Image below the analog clock (empty = none) |
| `clockImageFilter` | `invert(1)` | CSS filter for the image (`none` = original colors) |
| `clockBg`, `clockFace`, `clockHour`, `clockMinute`, `clockSecond` | | Clock colors (URL-encode `#` as `%23`) |
| `kiosk` | `0` | `1` hides the toolbar and the highlighter panel |

`highlight`, `filter`, the time-to-go bar and the channel switch work through the userscripts running inside the live frame.

## Usage

- **Row Highlighter:** a small panel appears top-right on live timing pages. A green dot means the row was found; the row is scrolled into view.
- **Archiver:** when **Flag status: Finished** appears, the results are saved (once per session, updated while they settle).
  - Browse, download CSV or delete at [live.chronomoto.com/archive](https://live.chronomoto.com/archive).
  - The newest 100 races are kept; older ones are dropped automatically. Download a CSV of anything you want to keep longer.
  - The archive page updates by itself.
- **Split View:**
  - The top shows live timing with the clock beside it. The bottom shows the archive.
  - A thin bar under the live panel shows the time to go.
  - Drag the dividers or use the snap buttons to resize. **↺** reloads a panel; **↗ open** opens it in a new tab.

## Repository structure

```
advanced-chronomoto/
├── install.html                        # desktop install page (Tampermonkey)
├── split-view/
│   ├── index.html                      # live + clock + archive split view
│   └── logo-214.jpg                    # default image below the clock
├── userscripts/                        # also the kiosk's Chromium extension
│   ├── manifest.json
│   ├── chronomoto-highlight.user.js
│   └── chronomoto-archiver.user.js
└── raspberry-pi/
    ├── setup.sh                        # install / update on Raspberry Pi OS Lite
    ├── kiosk.sh                        # settings → URL → cage + Chromium
    ├── chronomoto-kiosk.service        # systemd unit (tty1)
    ├── chronomoto-kiosk-restart.*      # daily restart at 05:00 (timer + service)
    └── chronomoto.conf.example         # → /etc/chronomoto.conf
```

## License

Copyright (C) 2026 hd214

This project is licensed under the [GNU General Public License v3.0](LICENSE).

Not affiliated with Chronomoto / live.chronomoto.com.
