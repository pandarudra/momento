/** Picks the hue a person would name when looking at a cover, for the Cover theme. */

function toOklab(r, g, b) {
  const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** @param {Uint8ClampedArray} rgba */
export function dominantHue(rgba) {
  const bins = Array.from({ length: 24 }, () => ({ w: 0, a: 0, b: 0 }));
  let total = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const [L, a, b] = toOklab(rgba[i], rgba[i + 1], rgba[i + 2]);
    const chroma = Math.hypot(a, b);
    total += chroma;
    if (chroma < 0.03 || L < 0.12) continue;
    const bin = bins[Math.floor(((Math.atan2(b, a) + Math.PI) / (2 * Math.PI)) * 24) % 24];
    const w = chroma ** 1.5;
    bin.w += w;
    bin.a += a * w;
    bin.b += b * w;
  }
  const best = bins.reduce((x, y) => (y.w > x.w ? y : x));
  if (best.w === 0 || total / (rgba.length / 4) < 0.012) return { hue: 250, chroma: 0 };
  const hue = Math.round((Math.atan2(best.b, best.a) * 180) / Math.PI + 360) % 360;
  return { hue, chroma: 1 };
}

const cache = new Map();

export async function coverColor(url) {
  if (!url) return { hue: 250, chroma: 1 };
  if (cache.has(url)) return cache.get(url);
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, 32, 32);
    const result = dominantHue(ctx.getImageData(0, 0, 32, 32).data);
    cache.set(url, result);
    return result;
  } catch {
    return { hue: 250, chroma: 1 };
  }
}
