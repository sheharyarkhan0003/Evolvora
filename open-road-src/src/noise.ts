/* Seeded random numbers and smooth 2D noise. Same seed, same world. */

export function hashSeed(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* A random number 0..1 that belongs to a grid cell. */
export function cellRand(ix: number, iz: number, salt: number) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(salt, 2147483647 - 58);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

const GX = new Float64Array(16), GY = new Float64Array(16);
for (let i = 0; i < 16; i++) { GX[i] = Math.cos(i * Math.PI / 8) * 1.45; GY[i] = Math.sin(i * Math.PI / 8) * 1.45; }

export class Noise {
  private p = new Uint8Array(512);
  constructor(seed: number) {
    const r = rng(seed), a = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    for (let i = 0; i < 512; i++) this.p[i] = a[i & 255];
  }

  /* About -1..1. With `period` (a whole number up to 256) the noise repeats. */
  n(x: number, y: number, period = 256) {
    const xf = Math.floor(x), yf = Math.floor(y);
    const fx = x - xf, fy = y - yf, p = this.p;
    const x0 = (((xf % period) + period) % period) & 255, y0 = (((yf % period) + period) % period) & 255;
    const x1 = ((x0 + 1) % period) & 255, y1 = ((y0 + 1) % period) & 255;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = p[p[x0] + y0] & 15, b = p[p[x1] + y0] & 15, c = p[p[x0] + y1] & 15, d = p[p[x1] + y1] & 15;
    const na = GX[a] * fx + GY[a] * fy, nb = GX[b] * (fx - 1) + GY[b] * fy;
    const nc = GX[c] * fx + GY[c] * (fy - 1), nd = GX[d] * (fx - 1) + GY[d] * (fy - 1);
    const top = na + u * (nb - na), bot = nc + u * (nd - nc);
    return top + v * (bot - top);
  }

  fbm(x: number, y: number, octaves: number) {
    let s = 0, a = 0.55, f = 1;
    for (let i = 0; i < octaves; i++) { s += a * this.n(x * f + i * 17.3, y * f - i * 9.1); a *= 0.48; f *= 2.03; }
    return s;
  }

  /* Sharp crests, soft valleys: 0..1. */
  ridge(x: number, y: number, octaves: number) {
    let s = 0, a = 0.55, f = 1, w = 1;
    for (let i = 0; i < octaves; i++) {
      let r = 1 - Math.abs(this.n(x * f + i * 31.7, y * f + i * 11.9));
      r *= r * w; w = clamp(r * 1.6, 0, 1);
      s += a * r; a *= 0.5; f *= 2.07;
    }
    return s;
  }
}
