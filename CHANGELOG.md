# Changelog

All notable changes to **Shake Cursor** (`shake-cursor@tylerlmelton`) will be documented in this file.

## [1.1.0] - 2026-12-28

### Added
- Debian packaging (`debian/`) for Launchpad PPA builds as `cinnamon-extension-shake-cursor`, installing system-wide to `/usr/share/cinnamon/extensions/shake-cursor@tylerlmelton`.
- Demo recording (`screenshots/shake-cursor.webp`) embedded in `README.md`.

## [1.0.0] - 2026-12-19

### Added
- COSMIC-style shake-to-find cursor extension for Cinnamon (5.6–6.8+, including 6.6.9 and 6.8.7).
- Smooth, steady proportional cursor growth from `1.0x` up to `16.0x` while shaking, with configurable hold duration, growth speed, and shrink speed.
- Pure-GJS Xcursor binary loader (`xcursorLoader.js`) that renders the largest native frame from your active cursor theme into a GPU `Clutter.Image` for crisp enlargement.
- Optional **Live active cursor** rendering mode mirroring the exact active cursor sprite (I-beam, hand, resize arrows, etc.) via `Meta.CursorTracker`.
- Smart shake detector (`shakeDetector.js`) using smoothed directional segments, clamped turning angles, path tortuosity, amplitude, and speed to filter out straight flicks and tiny jitters, plus an option to ignore motion while mouse buttons are held.
- Direct `global.stage` overlay parenting so the enlarged cursor stays above windows, panels, menus, and popups across both Cinnamon 6.6 and 6.8+.
- Zero idle CPU usage via `Meta.IdleMonitor` and zero mutation of `org.cinnamon.desktop.interface cursor-size`.
- Installer script (`install.sh`) supporting copy install, `--symlink` dev mode, and `--uninstall`.
- Standalone `cjs` unit and compatibility test suite (`tests/test.js`).
