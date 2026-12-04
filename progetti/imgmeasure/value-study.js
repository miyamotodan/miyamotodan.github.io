// Funzioni pure per lo studio dei valori (luminosità, sfocatura, livelli).
// Nessun accesso al DOM: usabile sia nel browser (window.ValueStudy) sia in Node (test).
(function () {
    'use strict';

    const MAX_SIDE = 1600;

    // Luminosità 0..1 di un pixel; la trasparenza si compone su bianco.
    function pixelLuminance(r, g, b, a) {
        const t = a / 255;
        const rr = r * t + 255 * (1 - t);
        const gg = g * t + 255 * (1 - t);
        const bb = b * t + 255 * (1 - t);
        const lum = (0.2126 * rr + 0.7152 * gg + 0.0722 * bb) / 255;
        // Arrotonda l'errore di virgola mobile (bianco puro = 0.9999999999999999)
        return Math.min(1, Math.max(0, Math.round(lum * 1e9) / 1e9));
    }

    function fitSize(width, height, maxSide = MAX_SIDE) {
        const longest = Math.max(width, height);
        if (longest <= maxSide) return { width, height };
        const k = maxSide / longest;
        return {
            width: Math.max(1, Math.round(width * k)),
            height: Math.max(1, Math.round(height * k)),
        };
    }

    function computeLuminance(rgba, width, height) {
        const out = new Float32Array(width * height);
        for (let i = 0, p = 0; i < out.length; i++, p += 4) {
            out[i] = pixelLuminance(rgba[p], rgba[p + 1], rgba[p + 2], rgba[p + 3]);
        }
        return out;
    }

    function blurRadiusPx(percent, width, height) {
        const diagonal = Math.sqrt(width * width + height * height);
        return Math.max(0, Math.round((percent / 100) * diagonal));
    }

    // Una passata di media mobile su una riga/colonna (bordi replicati).
    function blurLine(src, dst, offset, stride, length, radius) {
        const at = (i) => src[offset + Math.min(length - 1, Math.max(0, i)) * stride];
        const size = 2 * radius + 1;
        let sum = 0;
        for (let k = -radius; k <= radius; k++) sum += at(k);
        for (let i = 0; i < length; i++) {
            dst[offset + i * stride] = sum / size;
            sum += at(i + radius + 1) - at(i - radius);
        }
    }

    function boxBlur(lum, width, height, radius) {
        let cur = Float32Array.from(lum);
        if (radius <= 0) return cur;
        let tmp = new Float32Array(cur.length);
        for (let pass = 0; pass < 3; pass++) {
            for (let y = 0; y < height; y++) blurLine(cur, tmp, y * width, 1, width, radius);
            for (let x = 0; x < width; x++) blurLine(tmp, cur, x, width, height, radius);
        }
        return cur;
    }

    // Stira l'istogramma tra 1° e 99° percentile.
    function autoContrast(lum) {
        const bins = new Uint32Array(256);
        for (let i = 0; i < lum.length; i++) bins[Math.round(lum[i] * 255)]++;
        const pick = (fraction) => {
            const target = lum.length * fraction;
            let acc = 0;
            for (let b = 0; b < 256; b++) {
                acc += bins[b];
                if (acc >= target) return b / 255;
            }
            return 1;
        };
        const lo = pick(0.01);
        const hi = pick(0.99);
        if (hi - lo < 1e-3) return Float32Array.from(lum);
        const out = new Float32Array(lum.length);
        for (let i = 0; i < lum.length; i++) {
            out[i] = Math.min(1, Math.max(0, (lum[i] - lo) / (hi - lo)));
        }
        return out;
    }

    function quantizeLevel(value, levels, threshold) {
        if (levels === 2) return value >= threshold ? 1 : 0;
        return Math.min(levels - 1, Math.floor(value * levels));
    }

    function levelToGray(index, levels) {
        return Math.round((index / (levels - 1)) * 255);
    }

    function valueAt(rgba, width, height, x, y) {
        if (x < 0 || y < 0) return null;
        const px = Math.floor(x);
        const py = Math.floor(y);
        if (px >= width || py >= height) return null;
        const p = (py * width + px) * 4;
        return pixelLuminance(rgba[p], rgba[p + 1], rgba[p + 2], rgba[p + 3]);
    }

    // opts: { mode: 'gray' | 'levels', levels, threshold, blurPercent, autoContrast }
    function processValueImage(rgba, width, height, opts) {
        let lum = computeLuminance(rgba, width, height);
        const radius = blurRadiusPx(opts.blurPercent, width, height);
        if (radius > 0) lum = boxBlur(lum, width, height, radius);
        if (opts.autoContrast) lum = autoContrast(lum);

        const out = new Uint8ClampedArray(width * height * 4);
        const levelIndex = opts.mode === 'levels' ? new Uint8Array(width * height) : null;
        for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
            let gray;
            if (levelIndex) {
                const idx = quantizeLevel(lum[i], opts.levels, opts.threshold);
                levelIndex[i] = idx;
                gray = levelToGray(idx, opts.levels);
            } else {
                gray = Math.round(lum[i] * 255);
            }
            out[p] = out[p + 1] = out[p + 2] = gray;
            out[p + 3] = 255;
        }
        return { rgba: out, levelIndex };
    }

    const ValueStudy = {
        pixelLuminance, fitSize, computeLuminance, blurRadiusPx, boxBlur,
        autoContrast, quantizeLevel, levelToGray, valueAt, processValueImage,
    };

    if (typeof module !== 'undefined' && module.exports) module.exports = ValueStudy;
    else window.ValueStudy = ValueStudy;
})();
