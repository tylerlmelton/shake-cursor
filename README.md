# Shake Cursor v1.1.0 (`shake-cursor@tylerlmelton`)

A COSMIC-style shake-to-find cursor extension for **Cinnamon** (`5.6`–`6.8+`). Rapidly shaking your mouse smoothly and steadily enlarges the cursor for as long as you keep shaking—making it effortless to spot on high-resolution or multi-monitor setups—then eases it cleanly back to normal size when you stop.

![Shake Cursor Demo](screenshots/shake-cursor.webp)

## Features

- **Steady, Proportional Growth** — Starts seamlessly from `1.0x` with no sudden jump and climbs smoothly as you keep shaking, all the way up to your configured maximum scale (`1.5x`–`16.0x`).
- **Crisp High-Resolution Rendering** — Includes a pure-GJS Xcursor binary loader (`xcursorLoader.js`) that extracts the largest native bitmap from your active cursor theme (e.g., `96×96` for Bibata themes) directly into a GPU `Clutter.Image` with exact hotspot alignment.
- **Optional Live Cursor Mode** — Switch to **Live active cursor** in settings if you prefer mirroring whatever cursor shape is currently shown (I-beam, pointer hand, resize arrows, etc.) via `Meta.CursorTracker`.
- **Top-Most Compositor Overlay** — Renders on `global.stage` above windows, panels, menus, and popups on both **Cinnamon 6.6.9** and **Cinnamon 6.8+**, without ever modifying `org.cinnamon.desktop.interface cursor-size` (so your cursor can never get stuck giant).
- **Smart Gesture Filtering** — Uses smoothed motion segments, clamped turning angles, path tortuosity, amplitude, and speed to recognize back-and-forth shakes and tight rapid circles while ignoring fast straight flicks across monitors, L-shaped moves, and tiny jitters. Optionally ignores motion while mouse buttons are held.
- **Zero Idle CPU Usage** — Uses `Meta.IdleMonitor` to pause polling completely when the pointer is stationary, and automatically yields when Cinnamon's built-in Screen Magnifier is active.

## Compatibility

- **Cinnamon:** `5.6`, `5.8`, `6.0`, `6.2`, `6.4`, `6.6` (tested for `6.6.9` CommonJS `require()` + `global.stage`), and `6.8` (tested on Linux Mint 27 / Cinnamon `6.8.7`).
- **Display Server:** Designed for Cinnamon's X11 backend and includes Wayland-safe focus inhibition (`seat.inhibit_unfocus()`).

## Installation

```bash
git clone https://github.com/tylerlmelton/shake-cursor.git
cd shake-cursor

# Copy install:
bash install.sh

# Or symlink install for development:
bash install.sh --symlink
```

Then:
1. Open **System Settings → Extensions** (or run `cinnamon-settings extensions`).
2. Enable **Shake Cursor** (`shake-cursor@tylerlmelton`).
3. Click the gear icon to tune scale, speed, sensitivity, or cursor style.

> **Tip:** To reload Cinnamon after updating on X11, press `Alt+F2`, type `r`, and press `Enter`.

### Uninstall

```bash
bash install.sh --uninstall
```

## Settings

| Setting | Default | Range / Options | Description |
| :--- | :--- | :--- | :--- |
| **Maximum cursor scale** | `8.0x` | `1.5x` – `16.0x` | Maximum enlargement multiplier while shaking |
| **Cursor rendering style** | High-res theme pointer | High-res theme pointer / Live active cursor | Crisp native theme arrow vs. live `Meta.CursorTracker` sprite |
| **Shake sensitivity** | `5` | `1` – `10` | Higher values trigger with gentler shakes |
| **Hold duration** | `350 ms` | `100` – `1500 ms` | How long the cursor stays enlarged after shaking stops |
| **Growth speed** | `4` | `1` – `10` | How steadily the cursor grows while shaking |
| **Shrink speed** | `5` | `1` – `10` | How quickly the cursor shrinks back to `1.0x` |
| **Ignore while a mouse button is held** | `On` | `On` / `Off` | Prevents triggering while dragging, drawing, or selecting text |

## Testing

Run the standalone `cjs` verification suite from the repository root:

```bash
cjs -I . tests/test.js
```

## File Overview

- `metadata.json` — Extension manifest (`shake-cursor@tylerlmelton`, v1.1.0)
- `settings-schema.json` — Cinnamon Extension Settings UI schema
- `extension.js` — Main lifecycle, `global.stage` Clutter overlay, animation loop, and idle monitor
- `shakeDetector.js` — Gesture detection engine (turning angles, tortuosity, amplitude, speed)
- `xcursorLoader.js` — Pure-GJS Xcursor theme resolver and binary parser
- `install.sh` — Installer supporting `--copy`, `--symlink`, and `--uninstall`
- `debian/` — Debian/Launchpad PPA packaging for `cinnamon-extension-shake-cursor`
- `tests/test.js` — Standalone `cjs` syntax, CommonJS/GJS compatibility, Xcursor, and gesture tests

## License

Licensed under the [GNU General Public License v3.0](LICENSE).
