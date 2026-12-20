#!/usr/bin/env cjs
// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
// Standalone verification test suite for Shake Cursor (shake-cursor@tylerlmelton).
// Run from repository root: cjs -I . tests/test.js

const GLib = imports.gi.GLib;
const XcursorLoader = imports.xcursorLoader;
const { ShakeDetector } = imports.shakeDetector;

const ROOT_DIR = GLib.get_current_dir();

function assert(cond, msg) {
    if (!cond)
        throw new Error(`ASSERTION FAILED: ${msg}`);
}

function readText(relPath) {
    let full = GLib.build_filenamev([ROOT_DIR, relPath]);
    let [ok, bytes] = GLib.file_get_contents(full);
    assert(ok && bytes, `Failed to read ${relPath}`);
    return new TextDecoder().decode(bytes);
}

// 1. Validate JSON manifests
let meta = JSON.parse(readText('metadata.json'));
assert(meta.uuid === 'shake-cursor@tylerlmelton', 'Unexpected UUID in metadata.json');
assert(meta.version === '1.0.0', 'Expected version 1.0.0 in metadata.json');
assert(Array.isArray(meta['cinnamon-version']) && meta['cinnamon-version'].includes('6.6') && meta['cinnamon-version'].includes('6.8'),
    'metadata.json must include Cinnamon 6.6 and 6.8');

let schema = JSON.parse(readText('settings-schema.json'));
assert(schema['max-scale'] && schema['max-scale'].max === 16.0, 'Expected max-scale max=16.0');
print('PASS: metadata.json & settings-schema.json');

// 2. Syntax-check extension.js
new Function(readText('extension.js'));
print('PASS: extension.js syntax');

// 3. Verify CommonJS require() compatibility (Cinnamon <= 6.6.9)
function simRequire(relPath) {
    let src = readText(relPath);
    let exports = {};
    let module = { exports };
    new Function('exports', 'module', src)(exports, module);
    return module.exports;
}

let cjsLoader = simRequire('xcursorLoader.js');
let cjsDetector = simRequire('shakeDetector.js');
assert(typeof cjsLoader.loadHighResPointer === 'function', 'CJS xcursorLoader export missing');
assert(typeof cjsDetector.ShakeDetector === 'function', 'CJS shakeDetector export missing');
print('PASS: CommonJS require() compatibility (Cinnamon 6.6.9)');

// 4. Verify Xcursor loader (when a standard cursor theme is present on the host)
let cursor = XcursorLoader.loadHighResPointer('Bibata-Modern-Classic')
    || XcursorLoader.loadHighResPointer('Adwaita')
    || XcursorLoader.loadHighResPointer('DMZ-White');
if (cursor) {
    assert(cursor.width > 0 && cursor.height > 0, 'Invalid Xcursor dimensions');
    assert(cursor.bytes && cursor.bytes.get_size() === cursor.width * cursor.height * 4, 'Invalid Xcursor byte length');
    assert(cursor.pixels instanceof Uint8Array && cursor.pixels.length === cursor.width * cursor.height * 4, 'Invalid Xcursor pixel array');
    print(`PASS: XcursorLoader (${cursor.width}x${cursor.height}, hot=${cursor.xhot},${cursor.yhot} from ${cursor.path})`);
} else {
    print('SKIP: XcursorLoader (no system Xcursor theme found in environment)');
}

// 5. Verify ShakeDetector gesture discrimination
function runScenario(name, points, opts = { sensitivity: 5, maxScale: 8.0, uiScale: 1.0 }) {
    let det = new ShakeDetector();
    let lastT = 0;
    for (let [x, y, t] of points) {
        det.push(x, y, t);
        lastT = t;
    }
    let res = det.evaluate(lastT, opts);
    assert(!Number.isNaN(res.totalTurnDeg) && !Number.isNaN(res.targetScale), `NaN in ${name}`);
    return res;
}

let straight = [];
for (let i = 0; i <= 25; i++) straight.push([100 + i * 80, 500, i * 12]);
assert(!runScenario('straight flick', straight).isShaking, 'Straight flick should not trigger');

let lshape = [];
for (let i = 0; i <= 10; i++) lshape.push([100 + i * 40, 200, i * 15]);
for (let i = 1; i <= 10; i++) lshape.push([500, 200 + i * 40, 150 + i * 15]);
assert(!runScenario('L-shape', lshape).isShaking, 'L-shape move should not trigger');

let fidget = [];
for (let i = 0; i <= 20; i++) fidget.push([500 + (i % 2 ? 12 : -12), 500, i * 20]);
assert(!runScenario('tiny fidget', fidget).isShaking, 'Tiny fidget should not trigger');

let gentle = [];
for (let i = 0; i <= 24; i++) {
    let phase = (i / 24) * 3.0 * Math.PI;
    gentle.push([500 + Math.sin(phase) * 70, 500 + Math.cos(phase * 0.5) * 6, i * 13]);
}
let gRes = runScenario('gentle shake', gentle);
assert(gRes.isShaking, 'Gentle shake should trigger');

let vigorous = [];
for (let i = 0; i <= 36; i++) {
    let phase = (i / 36) * 6.0 * Math.PI;
    vigorous.push([500 + Math.sin(phase) * 120, 500, i * 12]);
}
let vRes = runScenario('vigorous shake', vigorous);
assert(vRes.isShaking && vRes.intensity >= gRes.intensity, 'Vigorous shake should trigger with >= intensity');

let circles = [];
for (let i = 0; i <= 32; i++) {
    let angle = (i / 32) * 4.0 * Math.PI;
    circles.push([500 + Math.cos(angle) * 60, 500 + Math.sin(angle) * 60, i * 12]);
}
assert(runScenario('tight circles', circles).isShaking, 'Tight fast circles should trigger');
print('PASS: ShakeDetector gesture scenarios');

// 6. Verify steady growth curve (no initial jump)
let det = new ShakeDetector();
let currentScale = 1.0;
let targetScale = 1.0;
let dt = 0.008;
for (let step = 0; step <= 250; step++) {
    let tMs = step * 8;
    let x = 500 + Math.sin((tMs / 1000) * 14 * Math.PI) * 100;
    det.push(x, 500, tMs);
    let res = det.evaluate(tMs, { sensitivity: 5, maxScale: 12.0, uiScale: 1.0 });
    if (res.isShaking) {
        let baseRate = 0.5 + (4 - 1) * 0.45;
        let vigor = 0.75 + 0.5 * (res.intensity || 0);
        targetScale = Math.min(12.0, targetScale + baseRate * vigor * dt);
    }
    currentScale += (targetScale - currentScale) * (1.0 - Math.exp(-7.0 * dt));
}
assert(currentScale > 3.5 && currentScale < 6.5, `Expected steady scale ~4.8x at 2s, got ${currentScale.toFixed(2)}x`);
print(`PASS: Steady growth curve (2.0s -> ${currentScale.toFixed(2)}x)`);

print('\nAll tests passed.');
