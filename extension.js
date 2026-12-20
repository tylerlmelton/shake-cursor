// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
// shake-cursor@tylerlmelton — COSMIC-style shake-to-find cursor for Cinnamon.
// Smoothly enlarges the cursor proportionally as you shake the mouse, rendering
// a crisp Clutter overlay above all windows without mutating system cursor-size.

const Clutter = imports.gi.Clutter;
const Cogl = imports.gi.Cogl;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const GObject = imports.gi.GObject;
const Meta = imports.gi.Meta;
const Main = imports.ui.main;
const Magnifier = imports.ui.magnifier;
const Settings = imports.ui.settings;

const UUID = 'shake-cursor@tylerlmelton';
const Extension = imports.ui.extension;
const Me = (Extension && typeof Extension.getCurrentExtension === 'function')
    ? Extension.getCurrentExtension()
    : null;

function _importLocal(name) {
    if (Me && Me.imports && Me.imports[name])
        return Me.imports[name];
    if (typeof require === 'function')
        return require('./' + name);
    let meta = imports.ui.extensionSystem.extensionMeta[UUID];
    if (meta && meta.path) {
        if (imports.searchPath.indexOf(meta.path) === -1)
            imports.searchPath.push(meta.path);
        return imports[name];
    }
    throw new Error(`[${UUID}] Unable to import local module: ${name}`);
}

const XcursorLoader = _importLocal('xcursorLoader');
const ShakeDetectorModule = _importLocal('shakeDetector');

let _FallbackCursorContent = null;
function _createLiveCursorContent() {
    if (Magnifier && typeof Magnifier.MouseSpriteContent === 'function')
        return new Magnifier.MouseSpriteContent();

    if (!_FallbackCursorContent) {
        _FallbackCursorContent = GObject.registerClass({
            Implements: [Clutter.Content],
        }, class ShakeLiveCursorContent extends GObject.Object {
            _init() {
                super._init();
                this._texture = null;
            }

            vfunc_get_preferred_size() {
                if (!this._texture)
                    return [false, 0, 0];
                return [true, this._texture.get_width(), this._texture.get_height()];
            }

            vfunc_paint_content(actor, node, _paintContext) {
                if (!this._texture)
                    return;
                let color = Clutter.Color.get_static(Clutter.StaticColor.WHITE);
                let [minFilter, magFilter] = actor.get_content_scaling_filters();
                let textureNode = new Clutter.TextureNode(
                    this._texture, color, minFilter, magFilter
                );
                node.add_child(textureNode);
                textureNode.add_rectangle(actor.get_content_box());
            }

            get texture() {
                return this._texture;
            }

            set texture(coglTexture) {
                if (this._texture === coglTexture)
                    return;
                this._texture = coglTexture;
                this.invalidate();
                this.invalidate_size();
            }
        });
    }
    return new _FallbackCursorContent();
}

const DESKTOP_INTERFACE_SCHEMA = 'org.cinnamon.desktop.interface';
const IDLE_TIMEOUT_MS = 1000;
const ACTIVE_POLL_MS = 12;   // ~83Hz while user is moving mouse
const ZOOMED_POLL_MS = 8;    // ~125Hz while enlarged cursor is tracking/animating
const SCALE_EPSILON = 1.015;

const BUTTON_MASK = (
    Clutter.ModifierType.BUTTON1_MASK |
    Clutter.ModifierType.BUTTON2_MASK |
    Clutter.ModifierType.BUTTON3_MASK
);

class ShakeCursorExtension {
    constructor(metadata) {
        this._metadata = metadata;
        this._enabled = false;

        // Extension settings
        this._settings = new Settings.ExtensionSettings(this, UUID);
        this._settings.bind('max-scale', 'maxScale', null);
        this._settings.bind('cursor-style', 'cursorStyle', this._onCursorStyleChanged.bind(this));
        this._settings.bind('sensitivity', 'sensitivity', null);
        this._settings.bind('hold-duration', 'holdDuration', null);
        this._settings.bind('grow-speed', 'growSpeed', null);
        this._settings.bind('shrink-speed', 'shrinkSpeed', null);
        this._settings.bind('ignore-while-pressed', 'ignoreWhilePressed', null);

        // Desktop cursor settings (read-only! we never mutate cursor-size)
        this._interfaceSettings = new Gio.Settings({ schema_id: DESKTOP_INTERFACE_SCHEMA });
        this._interfaceSignalIds = [];

        this._detector = new ShakeDetectorModule.ShakeDetector();
        this._cursorTracker = null;
        this._seat = null;
        this._cursorChangedId = 0;

        // Idle monitor & polling loop
        this._idleMonitor = null;
        this._idleWatchId = 0;
        this._activeWatchId = 0;
        this._isIdle = false;
        this._pollId = 0;
        this._currentPollMs = 0;

        // Animation & overlay state
        this._cursorActor = null;
        this._highResData = null;
        this._highResImage = null;
        this._liveContent = null;
        this._usingHighRes = false;

        this._overlayVisible = false;
        this._pointerHidden = false;
        this._unfocusInhibited = false;

        this._currentScale = 1.0;
        this._targetScale = 1.0;
        this._holdUntilMs = 0;
        this._lastTickMs = 0;
        this._lastX = 0;
        this._lastY = 0;
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;

        this._cursorTracker = (typeof Meta.CursorTracker.get_for_display === 'function')
            ? Meta.CursorTracker.get_for_display(global.display)
            : Meta.CursorTracker.get_for_screen(global.screen);

        let backend = (typeof Clutter.get_default_backend === 'function')
            ? Clutter.get_default_backend()
            : null;
        this._seat = (backend && typeof backend.get_default_seat === 'function')
            ? backend.get_default_seat()
            : null;

        this._cursorActor = new Clutter.Actor({
            name: 'shake-cursor-overlay',
            reactive: false,
            visible: false,
        });
        this._cursorActor.set_content_scaling_filters(
            Clutter.ScalingFilter.TRILINEAR,
            Clutter.ScalingFilter.LINEAR
        );
        // Parent directly to global.stage so the enlarged cursor renders above
        // panels, popup menus, and top_window_group on both Cinnamon 6.6 and 6.8+.
        global.stage.add_child(this._cursorActor);

        this._liveContent = _createLiveCursorContent();
        this._reloadHighResSprite();
        this._applyCursorContent();

        this._cursorChangedId = this._cursorTracker.connect('cursor-changed', () => {
            if (!this._usingHighRes || this._overlayVisible)
                this._syncLiveSprite();
        });

        this._interfaceSignalIds.push(
            this._interfaceSettings.connect('changed::cursor-theme', () => {
                this._reloadHighResSprite();
                this._applyCursorContent();
            })
        );
        this._interfaceSignalIds.push(
            this._interfaceSettings.connect('changed::cursor-size', () => {
                if (this._overlayVisible)
                    this._updateActorGeometry(this._lastX, this._lastY, this._currentScale);
            })
        );

        // Idle monitoring to consume zero CPU when mouse is stationary
        this._idleMonitor = (Meta.IdleMonitor && typeof Meta.IdleMonitor.get_core === 'function')
            ? Meta.IdleMonitor.get_core()
            : null;
        if (this._idleMonitor) {
            this._idleWatchId = this._idleMonitor.add_idle_watch(
                IDLE_TIMEOUT_MS,
                this._onBecameIdle.bind(this)
            );
            this._isIdle = this._idleMonitor.get_idletime() > IDLE_TIMEOUT_MS;
        } else {
            this._isIdle = false;
        }
        if (this._isIdle) {
            this._armUserActiveWatch();
        } else {
            this._startPolling(ACTIVE_POLL_MS);
        }

        global.log(`[${UUID}] v${this._metadata.version} enabled`);
    }

    disable() {
        if (!this._enabled)
            return;
        this._enabled = false;

        this._stopPolling();
        this._deactivateOverlay();
        this._detector.reset();

        if (this._idleMonitor) {
            if (this._idleWatchId) {
                this._idleMonitor.remove_watch(this._idleWatchId);
                this._idleWatchId = 0;
            }
            if (this._activeWatchId) {
                this._idleMonitor.remove_watch(this._activeWatchId);
                this._activeWatchId = 0;
            }
            this._idleMonitor = null;
        }

        if (this._cursorTracker && this._cursorChangedId) {
            this._cursorTracker.disconnect(this._cursorChangedId);
            this._cursorChangedId = 0;
        }

        for (let id of this._interfaceSignalIds)
            this._interfaceSettings.disconnect(id);
        this._interfaceSignalIds = [];

        if (this._cursorActor) {
            this._cursorActor.destroy();
            this._cursorActor = null;
        }

        this._highResImage = null;
        this._highResData = null;
        this._liveContent = null;
        this._cursorTracker = null;
        this._seat = null;

        if (this._settings) {
            this._settings.finalize();
            this._settings = null;
        }

        global.log(`[${UUID}] disabled`);
    }

    _onCursorStyleChanged() {
        if (!this._enabled)
            return;
        if (this.cursorStyle === 'highres' && !this._highResImage)
            this._reloadHighResSprite();
        this._applyCursorContent();
        if (this._overlayVisible)
            this._updateActorGeometry(this._lastX, this._lastY, this._currentScale);
    }

    _reloadHighResSprite() {
        this._highResData = null;
        this._highResImage = null;

        let themeName = this._interfaceSettings.get_string('cursor-theme');
        let loaded = XcursorLoader.loadHighResPointer(themeName);
        if (!loaded)
            return;

        try {
            let image = new Clutter.Image();
            let ok = false;
            if (typeof image.set_bytes === 'function') {
                ok = image.set_bytes(
                    loaded.bytes,
                    Cogl.PixelFormat.BGRA_8888_PRE,
                    loaded.width,
                    loaded.height,
                    loaded.width * 4
                );
            } else if (typeof image.set_data === 'function') {
                ok = image.set_data(
                    loaded.pixels,
                    Cogl.PixelFormat.BGRA_8888_PRE,
                    loaded.width,
                    loaded.height,
                    loaded.width * 4
                );
            }
            if (ok) {
                this._highResData = loaded;
                this._highResImage = image;
            }
        } catch (err) {
            global.logWarning(`[${UUID}] Failed to upload high-res cursor texture: ${err}`);
        }
    }

    _applyCursorContent() {
        if (!this._cursorActor)
            return;

        if (this.cursorStyle === 'highres' && this._highResImage) {
            this._usingHighRes = true;
            this._cursorActor.set_content(this._highResImage);
        } else {
            this._usingHighRes = false;
            this._cursorActor.set_content(this._liveContent);
            this._syncLiveSprite();
        }
    }

    _syncLiveSprite() {
        if (!this._cursorTracker || !this._liveContent)
            return;
        let sprite = this._cursorTracker.get_sprite();
        if (sprite)
            this._liveContent.texture = sprite;
    }

    _armUserActiveWatch() {
        if (!this._idleMonitor || this._activeWatchId)
            return;
        this._activeWatchId = this._idleMonitor.add_user_active_watch(() => {
            this._activeWatchId = 0;
            this._onBecameActive();
        });
    }

    _onBecameIdle() {
        this._isIdle = true;
        this._armUserActiveWatch();
        // Keep polling until any active shrink-out animation finishes cleanly
        if (!this._overlayVisible)
            this._stopPolling();
    }

    _onBecameActive() {
        this._isIdle = false;
        this._detector.reset();
        this._lastTickMs = GLib.get_monotonic_time() / 1000.0;
        this._startPolling(this._overlayVisible ? ZOOMED_POLL_MS : ACTIVE_POLL_MS);
    }

    _startPolling(intervalMs) {
        if (this._pollId && this._currentPollMs === intervalMs)
            return;
        this._stopPolling();
        this._currentPollMs = intervalMs;
        this._lastTickMs = GLib.get_monotonic_time() / 1000.0;
        this._pollId = GLib.timeout_add(GLib.PRIORITY_HIGH_IDLE, intervalMs, this._onTick.bind(this));
    }

    _stopPolling() {
        if (this._pollId) {
            GLib.source_remove(this._pollId);
            this._pollId = 0;
            this._currentPollMs = 0;
        }
    }

    _isMagnifierActive() {
        return !!(Main.magnifier && typeof Main.magnifier.isActive === 'function' && Main.magnifier.isActive());
    }

    _hideSystemCursor() {
        if (!this._cursorTracker)
            return;
        if (this._seat && !this._unfocusInhibited && typeof this._seat.inhibit_unfocus === 'function') {
            try {
                this._seat.inhibit_unfocus();
                this._unfocusInhibited = true;
            } catch (_e) {
                // Non-fatal on backends that don't require unfocus inhibition
            }
        }
        if (!this._pointerHidden) {
            this._cursorTracker.set_pointer_visible(false);
            this._pointerHidden = true;
        }
    }

    _showSystemCursor() {
        if (this._seat && this._unfocusInhibited && typeof this._seat.uninhibit_unfocus === 'function') {
            try {
                this._seat.uninhibit_unfocus();
            } catch (_e) {
                // Ignore
            }
            this._unfocusInhibited = false;
        }
        if (this._cursorTracker && this._pointerHidden) {
            this._cursorTracker.set_pointer_visible(true);
            this._pointerHidden = false;
        }
    }

    _activateOverlay(x, y) {
        if (!this._cursorActor)
            return;

        if (!this._usingHighRes)
            this._syncLiveSprite();

        this._overlayVisible = true;
        this._hideSystemCursor();
        global.stage.set_child_above_sibling(this._cursorActor, null);
        this._updateActorGeometry(x, y, this._currentScale);
        this._cursorActor.show();

        // Step up polling rate while zoomed for ultra-low-latency cursor tracking
        this._startPolling(ZOOMED_POLL_MS);
    }

    _deactivateOverlay() {
        this._overlayVisible = false;
        this._currentScale = 1.0;
        this._targetScale = 1.0;
        this._holdUntilMs = 0;

        if (this._cursorActor)
            this._cursorActor.hide();

        this._showSystemCursor();

        if (this._enabled) {
            if (this._isIdle)
                this._stopPolling();
            else
                this._startPolling(ACTIVE_POLL_MS);
        }
    }

    _getBaseDimensionsAndHotspot() {
        let uiScale = global.ui_scale || 1.0;
        let prefSize = (typeof Meta.prefs_get_cursor_size === 'function')
            ? Meta.prefs_get_cursor_size()
            : this._interfaceSettings.get_int('cursor-size');
        let baseLogical = Math.max(16, (prefSize || 24) * uiScale);

        if (this._usingHighRes && this._highResData) {
            let d = this._highResData;
            let aspect = d.height / d.width;
            let baseW = baseLogical;
            let baseH = baseLogical * aspect;
            let hotX = (d.xhot / d.width) * baseW;
            let hotY = (d.yhot / d.height) * baseH;
            return { baseW, baseH, hotX, hotY };
        }

        // Live active cursor sprite from Meta.CursorTracker
        let sprite = this._cursorTracker ? this._cursorTracker.get_sprite() : null;
        if (sprite) {
            let trackerScale = (typeof this._cursorTracker.get_scale === 'function')
                ? (this._cursorTracker.get_scale() || 1.0)
                : 1.0;
            let baseW = sprite.get_width() / trackerScale;
            let baseH = sprite.get_height() / trackerScale;
            let [xHot, yHot] = this._cursorTracker.get_hot();
            return {
                baseW,
                baseH,
                hotX: xHot / trackerScale,
                hotY: yHot / trackerScale,
            };
        }

        return { baseW: baseLogical, baseH: baseLogical, hotX: 0, hotY: 0 };
    }

    _updateActorGeometry(x, y, scale) {
        if (!this._cursorActor)
            return;

        let { baseW, baseH, hotX, hotY } = this._getBaseDimensionsAndHotspot();
        let w = Math.max(1, Math.round(baseW * scale));
        let h = Math.max(1, Math.round(baseH * scale));
        let posX = Math.round(x - hotX * scale);
        let posY = Math.round(y - hotY * scale);

        this._cursorActor.set_size(w, h);
        this._cursorActor.set_position(posX, posY);
    }

    _onTick() {
        if (!this._enabled)
            return GLib.SOURCE_REMOVE;

        // Never fight Cinnamon's built-in screen magnifier for cursor visibility
        if (this._isMagnifierActive()) {
            if (this._overlayVisible)
                this._deactivateOverlay();
            return GLib.SOURCE_CONTINUE;
        }

        let nowMs = GLib.get_monotonic_time() / 1000.0;
        let dt = Math.min(0.05, Math.max(0.001, (nowMs - this._lastTickMs) / 1000.0));
        this._lastTickMs = nowMs;

        let [x, y, mods] = global.get_pointer();
        this._lastX = x;
        this._lastY = y;

        let buttonPressed = !!(mods & BUTTON_MASK);
        let ignoreMotion = this.ignoreWhilePressed && buttonPressed;

        if (!ignoreMotion) {
            this._detector.push(x, y, nowMs);
        } else {
            this._detector.reset();
        }

        let maxScale = Math.max(1.25, this.maxScale || 4.0);
        let uiScale = global.ui_scale || 1.0;

        let result = ignoreMotion
            ? { isShaking: false, targetScale: 1.0 }
            : this._detector.evaluate(nowMs, {
                sensitivity: this.sensitivity || 5,
                maxScale,
                uiScale,
            });

        if (result.isShaking) {
            // Steady, continuous climb from 1.0x upward as long as the user keeps shaking.
            // Growth speed is independent of maxScale so high max values simply allow
            // longer shakes to keep growing smoothly without a sudden jump.
            let growSetting = this.growSpeed || 4;
            let baseRate = 0.5 + (growSetting - 1) * 0.45; // scale-units per second
            let vigor = 0.75 + 0.5 * (result.intensity || 0);
            this._targetScale = Math.min(maxScale, this._targetScale + (baseRate * vigor * dt));
            this._holdUntilMs = nowMs + (this.holdDuration || 350);

            if (!this._overlayVisible)
                this._activateOverlay(x, y);
        } else if (this._overlayVisible && nowMs >= this._holdUntilMs) {
            // Hold period expired -> begin smoothly shrinking back to 1.0x
            this._targetScale = 1.0;
        }

        if (this._overlayVisible) {
            let rate;
            if (this._targetScale >= this._currentScale) {
                // Gentle damping so the cursor glides steadily along the climb curve
                rate = 7.0;
            } else {
                // Smooth exponential shrink response
                rate = 2.5 + ((this.shrinkSpeed || 5) * 1.4);
            }

            let alpha = 1.0 - Math.exp(-rate * dt);
            this._currentScale += (this._targetScale - this._currentScale) * alpha;

            if (this._targetScale <= 1.0 && this._currentScale <= SCALE_EPSILON) {
                this._deactivateOverlay();
            } else {
                this._updateActorGeometry(x, y, this._currentScale);
            }
        }

        return GLib.SOURCE_CONTINUE;
    }
}

let extensionMeta = null;
let extension = null;

function init(metadata) {
    extensionMeta = metadata;
}

function enable() {
    if (extension)
        disable();
    extension = new ShakeCursorExtension(extensionMeta);
    extension.enable();
}

function disable() {
    if (extension) {
        try {
            extension.disable();
        } catch (err) {
            global.logError(err);
        } finally {
            extension = null;
        }
    }
}
