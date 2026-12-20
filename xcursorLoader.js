// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
// Pure-GJS Xcursor binary loader: extracts the highest-resolution frame
// from the active cursor theme for razor-sharp cursor scaling.

const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;

const XCURSOR_MAGIC = 0x72756358; // 'Xcur' little-endian
const XCURSOR_IMAGE_TYPE = 0xfffd0002;
const POINTER_CANDIDATES = ['left_ptr', 'default', 'arrow', 'top_left_arrow'];

function _getIconSearchDirs() {
    let dirs = [];
    let home = GLib.get_home_dir();
    if (home) {
        dirs.push(GLib.build_filenamev([home, '.icons']));
        dirs.push(GLib.build_filenamev([home, '.local', 'share', 'icons']));
    }
    let xdgDataDirs = GLib.get_system_data_dirs();
    for (let dir of xdgDataDirs) {
        dirs.push(GLib.build_filenamev([dir, 'icons']));
    }
    dirs.push('/usr/share/icons');
    dirs.push('/usr/share/pixmaps');

    // Deduplicate while preserving search priority
    let seen = new Set();
    return dirs.filter(d => {
        if (seen.has(d))
            return false;
        seen.add(d);
        return GLib.file_test(d, GLib.FileTest.IS_DIR);
    });
}

function _readInheritedThemes(themeDir) {
    let indexPath = GLib.build_filenamev([themeDir, 'index.theme']);
    if (!GLib.file_test(indexPath, GLib.FileTest.IS_REGULAR))
        return [];

    try {
        let keyFile = new GLib.KeyFile();
        keyFile.load_from_file(indexPath, GLib.KeyFileFlags.NONE);
        if (keyFile.has_key('Icon Theme', 'Inherits')) {
            let raw = keyFile.get_string('Icon Theme', 'Inherits');
            return raw.split(/[,;\s]+/).map(s => s.trim()).filter(Boolean);
        }
    } catch (_e) {
        // Ignore malformed index.theme files
    }
    return [];
}

function _findCursorFile(themeName) {
    let searchDirs = _getIconSearchDirs();
    let queue = [];
    if (themeName)
        queue.push(themeName);
    queue.push('default', 'Adwaita', 'DMZ-White', 'DMZ-Black');

    let visited = new Set();
    while (queue.length > 0) {
        let currentTheme = queue.shift();
        if (!currentTheme || visited.has(currentTheme))
            continue;
        visited.add(currentTheme);

        for (let baseDir of searchDirs) {
            let themeDir = GLib.build_filenamev([baseDir, currentTheme]);
            if (!GLib.file_test(themeDir, GLib.FileTest.IS_DIR))
                continue;

            let cursorsDir = GLib.build_filenamev([themeDir, 'cursors']);
            if (GLib.file_test(cursorsDir, GLib.FileTest.IS_DIR)) {
                for (let name of POINTER_CANDIDATES) {
                    let candidatePath = GLib.build_filenamev([cursorsDir, name]);
                    if (GLib.file_test(candidatePath, GLib.FileTest.EXISTS))
                        return candidatePath;
                }
            }

            let inherits = _readInheritedThemes(themeDir);
            for (let parent of inherits) {
                if (!visited.has(parent))
                    queue.push(parent);
            }
        }
    }

    return null;
}

/**
 * Parse an Xcursor binary file and return the largest image chunk.
 *
 * @param {string} filePath
 * @returns {{ width: number, height: number, xhot: number, yhot: number, bytes: GLib.Bytes, path: string } | null}
 */
function parseXcursorFile(filePath) {
    let ok, contents;
    try {
        [ok, contents] = GLib.file_get_contents(filePath);
    } catch (_e) {
        return null;
    }
    if (!ok || !contents || contents.byteLength < 16)
        return null;

    let u8 = contents instanceof Uint8Array
        ? contents
        : new Uint8Array(contents);
    let view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

    let magic = view.getUint32(0, true);
    if (magic !== XCURSOR_MAGIC)
        return null;

    let headerSize = view.getUint32(4, true);
    let ntoc = view.getUint32(12, true);
    if (headerSize < 16 || headerSize + ntoc * 12 > u8.byteLength)
        return null;

    let bestPos = -1;
    let bestNominal = -1;

    for (let i = 0; i < ntoc; i++) {
        let off = headerSize + i * 12;
        let type = view.getUint32(off, true);
        let subtype = view.getUint32(off + 4, true);
        let position = view.getUint32(off + 8, true);

        if (type === XCURSOR_IMAGE_TYPE && subtype > bestNominal) {
            // Take the first frame of the largest nominal size
            bestNominal = subtype;
            bestPos = position;
        }
    }

    if (bestPos < 0 || bestPos + 36 > u8.byteLength)
        return null;

    let chunkHeaderSize = view.getUint32(bestPos, true);
    let chunkType = view.getUint32(bestPos + 4, true);
    if (chunkType !== XCURSOR_IMAGE_TYPE || chunkHeaderSize < 36)
        return null;

    let width = view.getUint32(bestPos + 16, true);
    let height = view.getUint32(bestPos + 20, true);
    let xhot = view.getUint32(bestPos + 24, true);
    let yhot = view.getUint32(bestPos + 28, true);

    if (width === 0 || height === 0 || width > 1024 || height > 1024)
        return null;

    let pixelOffset = bestPos + chunkHeaderSize;
    let pixelByteLength = width * height * 4;
    if (pixelOffset + pixelByteLength > u8.byteLength)
        return null;

    // Slice out a tight Uint8Array copy so GLib.Bytes owns only the image pixels
    let pixels = u8.slice(pixelOffset, pixelOffset + pixelByteLength);

    return {
        width,
        height,
        xhot,
        yhot,
        pixels,
        bytes: GLib.Bytes.new(pixels),
        path: filePath,
    };
}

/**
 * Load the highest-resolution pointer sprite for the given Xcursor theme name.
 *
 * @param {string} themeName
 * @returns {{ width: number, height: number, xhot: number, yhot: number, pixels: Uint8Array, bytes: GLib.Bytes, path: string } | null}
 */
function loadHighResPointer(themeName) {
    let path = _findCursorFile(themeName);
    if (!path)
        return null;
    return parseXcursorFile(path);
}

// CommonJS exports for Cinnamon <= 6.6 require() compatibility alongside GJS imports
if (typeof exports !== 'undefined') {
    exports.loadHighResPointer = loadHighResPointer;
    exports.parseXcursorFile = parseXcursorFile;
}
