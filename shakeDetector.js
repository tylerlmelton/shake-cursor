// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
// Shake detection engine inspired by COSMIC & KDE Plasma's shake-to-find cursor.
// Uses smoothed motion segments, clamped turning angles, path tortuosity,
// and velocity to detect deliberate shaking without false positives on fast flicks.

const WINDOW_MS = 500;
const MIN_SAMPLE_DIST_PX = 2;
const MIN_SEGMENT_LEN_PX = 12;

function _clamp(val, min, max) {
    if (val < min)
        return min;
    if (val > max)
        return max;
    return val;
}

var ShakeDetector = class ShakeDetector {
    constructor() {
        this._samples = [];
    }

    reset() {
        this._samples.length = 0;
    }

    /**
     * Record a pointer sample if it moved beyond the micro-jitter floor.
     *
     * @param {number} x
     * @param {number} y
     * @param {number} nowMs Monotonic timestamp in milliseconds
     * @returns {boolean} Whether the sample was added
     */
    push(x, y, nowMs) {
        let len = this._samples.length;
        if (len > 0) {
            let prev = this._samples[len - 1];
            let dx = x - prev.x;
            let dy = y - prev.y;
            if ((dx * dx + dy * dy) < (MIN_SAMPLE_DIST_PX * MIN_SAMPLE_DIST_PX))
                return false;
        }

        this._samples.push({ x, y, t: nowMs });
        this._prune(nowMs);
        return true;
    }

    _prune(nowMs) {
        let cutoff = nowMs - WINDOW_MS;
        let firstValid = 0;
        while (firstValid < this._samples.length && this._samples[firstValid].t < cutoff)
            firstValid++;
        if (firstValid > 0)
            this._samples.splice(0, firstValid);
    }

    /**
     * Evaluate whether the recent pointer history represents a shake gesture,
     * and compute a proportional target scale factor.
     *
     * @param {number} nowMs
     * @param {{ sensitivity: number, maxScale: number, uiScale: number }} opts
     * @returns {{ isShaking: boolean, intensity: number, targetScale: number, totalTurnDeg: number, tortuosity: number, normDist: number, speed: number }}
     */
    evaluate(nowMs, opts) {
        this._prune(nowMs);

        let samples = this._samples;
        if (samples.length < 3) {
            return {
                isShaking: false,
                intensity: 0,
                targetScale: 1.0,
                totalTurnDeg: 0,
                tortuosity: 1.0,
                normDist: 0,
                speed: 0,
            };
        }

        let uiScale = Math.max(1.0, opts.uiScale || 1.0);
        let sensitivity = _clamp(opts.sensitivity || 5, 1, 10);
        let maxScale = Math.max(1.25, opts.maxScale || 4.0);

        let minX = samples[0].x;
        let maxX = samples[0].x;
        let minY = samples[0].y;
        let maxY = samples[0].y;
        let totalDist = 0;

        for (let i = 1; i < samples.length; i++) {
            let p0 = samples[i - 1];
            let p1 = samples[i];
            totalDist += Math.hypot(p1.x - p0.x, p1.y - p0.y);
            if (p1.x < minX) minX = p1.x;
            if (p1.x > maxX) maxX = p1.x;
            if (p1.y < minY) minY = p1.y;
            if (p1.y > maxY) maxY = p1.y;
        }

        // Build smoothed directional segments (each >= MIN_SEGMENT_LEN_PX * uiScale)
        // so 1-2px stair-stepping doesn't create artificial turning angles.
        let minSeg = MIN_SEGMENT_LEN_PX * uiScale;
        let segments = [];
        let anchor = samples[0];
        for (let i = 1; i < samples.length; i++) {
            let dx = samples[i].x - anchor.x;
            let dy = samples[i].y - anchor.y;
            let len = Math.hypot(dx, dy);
            if (len >= minSeg) {
                segments.push({ dx, dy, len });
                anchor = samples[i];
            }
        }

        let totalTurnDeg = 0;
        let sharpReversals = 0;
        for (let i = 1; i < segments.length; i++) {
            let a = segments[i - 1];
            let b = segments[i];
            let denom = a.len * b.len;
            if (denom <= 0)
                continue;
            // Strictly clamp to [-1, 1] to prevent floating-point NaN from Math.acos
            let cosTheta = _clamp((a.dx * b.dx + a.dy * b.dy) / denom, -1.0, 1.0);
            let turnDeg = Math.acos(cosTheta) * (180 / Math.PI);
            totalTurnDeg += turnDeg;
            if (turnDeg >= 100)
                sharpReversals++;
        }

        let normDist = totalDist / uiScale;
        let boundsDiag = Math.hypot(maxX - minX, maxY - minY) / uiScale;
        let tortuosity = normDist / Math.max(boundsDiag, 40);

        let spanMs = Math.max(80, samples[samples.length - 1].t - samples[0].t);
        let speed = normDist / (spanMs / 1000.0);

        // Map sensitivity [1..10] (default 5) to trigger thresholds:
        //   sens 1  -> harder to trigger
        //   sens 5  -> balanced default
        //   sens 10 -> very responsive
        let sensNorm = (sensitivity - 5) / 5.0; // -0.8 .. +1.0
        let minTurnDeg = 300 - sensNorm * 110;       // ~388° at 1, 300° at 5, 190° at 10
        let minTortuosity = 2.2 - sensNorm * 0.55;   // ~2.64 at 1, 2.2 at 5, 1.65 at 10
        let minTravel = 220 - sensNorm * 95;         // ~296px at 1, 220px at 5, 125px at 10
        let minSpeed = 600 - sensNorm * 240;         // ~792 at 1, 600 at 5, 360 at 10
        let minAmplitude = 55 - sensNorm * 20;       // ~71px at 1, 55px at 5, 35px at 10

        let isShaking = (
            boundsDiag >= minAmplitude &&
            totalTurnDeg >= minTurnDeg &&
            tortuosity >= minTortuosity &&
            normDist >= minTravel &&
            speed >= minSpeed &&
            (sharpReversals >= 1 || totalTurnDeg >= minTurnDeg * 1.35)
        );

        let intensity = 0;
        let targetScale = 1.0;

        if (isShaking) {
            // Smoothly scale intensity from 0..1 based on how vigorously the user is shaking
            let turnFactor = Math.max(0, (totalTurnDeg - minTurnDeg) / 600.0);
            let tortFactor = Math.max(0, (tortuosity - minTortuosity) / 3.5);
            let distFactor = Math.max(0, (normDist - minTravel) / 1000.0);

            intensity = _clamp(turnFactor * 0.45 + tortFactor * 0.35 + distFactor * 0.25, 0.0, 1.0);
            targetScale = 1.0 + intensity * (maxScale - 1.0);
        }

        return {
            isShaking,
            intensity,
            targetScale,
            totalTurnDeg,
            tortuosity,
            normDist,
            speed,
        };
    }
};

// CommonJS export for Cinnamon <= 6.6 require() compatibility alongside GJS imports
if (typeof exports !== 'undefined') {
    exports.ShakeDetector = ShakeDetector;
}
