import { Noise, clamp, lerp, smooth } from "./noise";

/* The land and the road through it, as pure maths (no drawing here).
   Units are metres. Heading 0 looks along -z; a positive turn goes right. */

export type Place = "hills" | "coast" | "desert";
export type RoadStyle = "gentle" | "winding" | "twisty";

export const STEP = 2;          // metres between points of the road's middle line
export const HALF = 3.8;        // half the width of the asphalt
export const FLAT = 6.2;        // the land is level with the road up to here
const BLEND = 38;               // then it eases back into the natural land
const REACH = FLAT + BLEND;
const WIN = 90;                 // points each side used to smooth the road's height

const STYLES = {
  gentle: { k: 1 / 170, swing: 0.55, wave: 520 },
  winding: { k: 1 / 80, swing: 0.95, wave: 300 },
  twisty: { k: 1 / 36, swing: 1.35, wave: 135 },
};

/* A company board, gate or building beside the road. `item` says which one. */
export interface Stop { item: number; i: number; side: -1 | 1; lap: number }
export interface Plan { gaps: number[]; wide: boolean[]; rest: number; first: number }

export class World {
  readonly stops: Stop[] = [];
  private next = 0; private nextAt: number;
  private noise: Noise;
  private wander: Noise;
  // The middle line. y and bank are ready only up to `count`.
  x: number[] = []; z: number[] = []; th: number[] = []; k: number[] = [];
  y: number[] = []; bank: number[] = [];
  rail: number[] = [];          // bit 1: rail on the left, bit 2: rail on the right
  private raw: number[] = [];
  private weights: number[] = [];

  // Result of the last road lookup.
  d = 1e9; lat = 0; roadY = 0; roadBank = 0; idx = 0;

  constructor(seed: number, readonly place: Place, readonly style: RoadStyle, readonly plan: Plan) {
    this.nextAt = plan.first;
    this.noise = new Noise(seed);
    this.wander = new Noise(seed ^ 0x5bd1e995);
    let sum = 0;
    for (let i = -WIN; i <= WIN; i++) { const w = Math.exp(-((i / WIN) ** 2) * 3); this.weights.push(w); sum += w; }
    this.weights = this.weights.map(w => w / sum);
    this.x.push(this.centre(1600)); this.z.push(1600); this.th.push(0); this.k.push(0);
    this.raw.push(this.rawHeight(0));
  }

  get count() { return this.y.length; }

  /* The valley (or shore) the road follows. */
  centre(z: number) {
    return this.wander.n(z / 2600, 3.7) * 900 + this.wander.n(z / 900, 8.1) * 210;
  }

  /* ---------- the natural land ---------- */
  base(x: number, z: number) {
    const N = this.noise, u = x - this.centre(z), au = Math.abs(u);
    if (this.place === "hills") {
      let h = 25 + 17 * N.fbm(x / 430, z / 430, 3) + 3.2 * N.fbm(x / 90, z / 90, 2);
      const m = smooth(170, 1500, au);
      h += m * (40 + 330 * N.ridge(x / 1500, z / 1500, 5));
      h += smooth(60, 420, au) * 26 * N.n(x / 300 + 9, z / 300);
      const lake = smooth(0.12, 0.5, N.n(x / 1100 + 40, z / 1100)) * smooth(45, 200, au) * (1 - m * 0.6);
      return h - lake * 62;
    }
    if (this.place === "coast") {
      let h = 21 + 13 * N.fbm(x / 340, z / 340, 3) + 2.6 * N.fbm(x / 70, z / 70, 2);
      h += smooth(90, 1200, -u) * (45 + 330 * N.ridge(x / 1250, z / 1250, 5));
      const shore = 95 + 75 * N.n(x / 900 + 5, z / 380) + 22 * N.n(x / 90, z / 90);
      h = lerp(h, -16, smooth(shore - 38, shore + 24, u));
      // A few rocky islands out at sea.
      const isle = N.n(x / 420 + 70, z / 420);
      return h + smooth(shore + 160, shore + 380, u) * smooth(0.38, 0.75, isle) * 85;
    }
    let h = 20 + 7 * N.fbm(x / 380, z / 380, 3) + 1.4 * N.fbm(x / 45, z / 45, 2);
    const mesa = N.fbm(x / 760 + 3, z / 760, 4) + smooth(200, 1500, au) * 0.24;
    const away = smooth(38, 240, au);
    const rough = N.fbm(x / 60, z / 60, 2);
    h += away * (smooth(0.10, 0.17, mesa + rough * 0.03) * 46 + smooth(0.27, 0.33, mesa + rough * 0.03) * 58 + smooth(0.42, 0.47, mesa) * 64);
    return h + away * smooth(-0.1, 0.4, mesa) * 16 * (0.5 + N.n(x / 120, z / 120));
  }

  /* 0..1: how wooded a spot is. */
  forest(x: number, z: number) {
    const N = this.noise, v = N.fbm(x / 270 + 200, z / 270 - 90, 3);
    return this.place === "desert" ? smooth(-0.3, 0.5, v) * 0.16 : smooth(-0.02, 0.32, v);
  }

  /* ---------- the road ---------- */
  private rawHeight(i: number) {
    const h = this.base(this.x[i], this.z[i]);
    return this.place === "desert" ? h : Math.max(h, 6.5);
  }

  private extend() {
    const st = STYLES[this.style], i = this.x.length - 1;
    const x = this.x[i], z = this.z[i], th = this.th[i], s = i * STEP;
    // Aim along the valley, pulled back towards its middle, swinging from side to side.
    const along = Math.atan((this.centre(z - 60) - this.centre(z + 60)) / 120);
    const pull = clamp((this.centre(z) - x) * 0.006, -0.9, 0.9);
    let sw = this.wander.fbm(s / st.wave, 50.5, 2) * 2.1;
    sw = Math.sign(sw) * Math.max(0, Math.abs(sw) - 0.12);
    // Prefer to go round steep ground and not over it.
    const ax = Math.cos(th) * 26, az = Math.sin(th) * 26, fx = Math.sin(th) * 34, fz = -Math.cos(th) * 34;
    const side = this.base(x + fx + ax, z + fz + az) - this.base(x + fx - ax, z + fz - az);
    const aim = clamp(along + pull + sw * st.swing - clamp(side * 0.03, -0.5, 0.5), -1.25, 1.25);
    const want = clamp((aim - th) * 0.022, -st.k, st.k);
    const k = this.k[i] + clamp(want - this.k[i], -st.k * 0.055, st.k * 0.055);
    const mid = th + k * STEP / 2;
    this.x.push(x + Math.sin(mid) * STEP);
    this.z.push(z - Math.cos(mid) * STEP);
    this.th.push(th + k * STEP);
    this.k.push(k);
    this.raw.push(this.rawHeight(i + 1));
  }

  /* Make the road ready up to point n. */
  ensure(n: number) {
    while (this.x.length < n + WIN + 1) this.extend();
    while (this.y.length < n) {
      const i = this.y.length;
      let h = 0;
      for (let j = -WIN; j <= WIN; j++) h += this.raw[Math.max(0, i + j)] * this.weights[j + WIN];
      this.y.push(h);
      this.bank.push(clamp(this.k[i] * 4.5, -0.055, 0.055));
      this.rail.push(0);
    }
    this.settle();
  }

  /* Put the stops on the road, each on the straightest bit near its place. After the last one there is a long quiet drive, then they come again. */
  private settle() {
    const p = this.plan, n = p.gaps.length; if (!n) return;
    while (this.nextAt + 40 < this.count) {
      const item = this.next % n, at = this.nextAt; let best = at, low = 1e9;
      for (let i = at - 16; i <= at + 16; i += 4) { let bend = Math.abs(i - at) * 1e-5; for (let j = i - 45; j <= i + 5; j += 5) bend += Math.abs(this.k[Math.max(0, j)]); if (bend < low) { low = bend; best = i; } }
      // Boards take turns: left, right, left. Big buildings go on the higher, drier side.
      let side: -1 | 1 = this.next % 2 ? 1 : -1;
      if (p.wide[item]) { const h = (s: number) => this.base(this.x[best] + Math.cos(this.th[best]) * 30 * s, this.z[best] + Math.sin(this.th[best]) * 30 * s), a = Math.abs(h(-1) - this.y[best]) + (h(-1) < 2 ? 50 : 0), b = Math.abs(h(1) - this.y[best]) + (h(1) < 2 ? 50 : 0); side = a <= b ? -1 : 1; }
      this.stops.push({ item, i: best, side, lap: Math.floor(this.next / n) });
      this.next++; this.nextAt = at + (this.next % n === 0 ? p.rest : p.gaps[this.next % n]);
    }
  }

  /* Keep trees and poles from hiding a stop. Uses the last road lookup. */
  clear(idx: number, lat: number) {
    for (const s of this.stops) {
      const wide = this.plan.wide[s.item], d = s.i - idx; if (d < (wide ? -26 : -5) || d > 62) continue;
      if (lat * s.side > 0 && Math.abs(lat) < (wide ? 62 : 20)) return true;
    }
    return false;
  }

  /* First ready point with z at or below the value. z only ever falls along the road. */
  indexAtZ(z: number) {
    let a = 0, b = this.count - 1;
    while (a < b) { const m = (a + b) >> 1; if (this.z[m] > z) a = m + 1; else b = m; }
    return a;
  }

  /* Nearest point of the road between points lo and hi. */
  nearest(px: number, pz: number, lo: number, hi: number) {
    let best = -1, bd = 1e18;
    for (let i = lo; i <= hi; i += 5) {
      const dx = px - this.x[i], dz = pz - this.z[i], d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = i; }
    }
    if (best < 0) { this.d = 1e9; return; }
    const a = Math.max(0, best - 5), b = Math.min(this.count - 1, best + 5);
    for (let i = a; i <= b; i++) {
      const dx = px - this.x[i], dz = pz - this.z[i], d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = i; }
    }
    this.onto(px, pz, best);
  }

  private onto(px: number, pz: number, i: number) {
    let dx = px - this.x[i], dz = pz - this.z[i];
    let al = dx * Math.sin(this.th[i]) - dz * Math.cos(this.th[i]);
    if (al < 0 && i > 0) { i--; dx = px - this.x[i]; dz = pz - this.z[i]; al = dx * Math.sin(this.th[i]) - dz * Math.cos(this.th[i]); }
    const j = Math.min(i + 1, this.count - 1), t = clamp(al / STEP, 0, 1);
    const cx = lerp(this.x[i], this.x[j], t), cz = lerp(this.z[i], this.z[j], t), th = lerp(this.th[i], this.th[j], t);
    dx = px - cx; dz = pz - cz;
    this.d = Math.hypot(dx, dz);
    this.lat = dx * Math.cos(th) + dz * Math.sin(th);
    this.roadY = lerp(this.y[i], this.y[j], t);
    this.roadBank = lerp(this.bank[i], this.bank[j], t);
    this.idx = i + t;
  }

  /* Land height after the road is cut into it. `sink` hides the land under the asphalt. */
  shaped(base: number, sinkTo: number, sink: number) {
    if (this.d >= REACH) return base;
    const ry = this.roadY - this.roadBank * clamp(this.lat, -FLAT, FLAT) - 0.10;
    if (this.d < sinkTo) return ry - sink;
    return lerp(ry, base, smooth(FLAT, REACH, this.d));
  }

  /* The surface under a wheel, near road point `near`. */
  ground(px: number, pz: number, near: number) {
    const n = Math.floor(near);
    this.nearest(px, pz, Math.max(0, n - 60), Math.min(this.count - 1, n + 60));
    if (this.d < HALF + 0.9) return this.roadY - this.roadBank * this.lat;
    return this.shaped(this.d < REACH ? (this.d < FLAT ? 0 : this.base(px, pz)) : this.base(px, pz), 0, 0);
  }

  static readonly REACH = REACH;
}
