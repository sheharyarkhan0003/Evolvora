import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { clamp, lerp } from "./noise";
import { patch } from "./shared";

/* The cars. Each body is one smooth skin stretched over cross-sections. The
   details (lamps, grilles, door lines, window openings, wheel arches) are drawn
   by the material from the point's place on the car, so they stay sharp at any
   distance. The windows are real openings with glass, seats and a driver. */

export type VehicleId = "coupe" | "wagon" | "bus";

export interface Spec {
  name: string; note: string;
  power: number; top: number; brake: number; grip: number; base: number; turn: number; roll: number; cam: number; camUp: number;
}
export const SPECS: Record<VehicleId, Spec> = {
  coupe: { name: "Coupe", note: "Fast and low", power: 190, top: 64, brake: 10.5, grip: 1.06, base: 2.6, turn: 0.58, roll: 0.010, cam: 6.0, camUp: 1.85 },
  wagon: { name: "4×4", note: "Best off the road", power: 120, top: 50, brake: 9, grip: 0.92, base: 2.75, turn: 0.6, roll: 0.022, cam: 6.9, camUp: 2.35 },
  bus: { name: "Bus", note: "Slow and heavy", power: 62, top: 33, brake: 6.5, grip: 0.74, base: 5.6, turn: 0.72, roll: 0.024, cam: 12.5, camUp: 4.3 },
};

type Pts = [number, number][];
/* Smooth curve through points, without overshoot. */
function curve(p: Pts) {
  const n = p.length, m: number[] = [], s: number[] = [];
  for (let i = 0; i < n - 1; i++) s.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]));
  for (let i = 0; i < n; i++) m.push(i === 0 ? s[0] : i === n - 1 ? s[n - 2] : s[i - 1] * s[i] <= 0 ? 0 : 2 * s[i - 1] * s[i] / (s[i - 1] + s[i]));
  return (x: number) => {
    if (x <= p[0][0]) return p[0][1]; if (x >= p[n - 1][0]) return p[n - 1][1];
    let i = 0; while (p[i + 1][0] < x) i++;
    const h = p[i + 1][0] - p[i][0], t = (x - p[i][0]) / h, a = t * t, b = a * t;
    return (2 * b - 3 * a + 1) * p[i][1] + (b - 2 * a + t) * h * m[i] + (-2 * b + 3 * a) * p[i + 1][1] + (b - a) * h * m[i + 1];
  };
}

interface Skin {
  z0: number; z1: number; stations: number; low: number;
  top: (z: number) => number; half: (z: number) => number; hump: (z: number) => number;
  lean: number; tuck: number; crown: number; round: number; inset: number;
}
const SIDE = 18, ROUND = 7, DECK = 7, HALFN = SIDE + ROUND + DECK;

/* aS.x runs 0..1 up the side, 1..2 round the shoulder, 2..3 over the top. aS.y is the height of the top here. */
function skin(o: Skin) {
  const P: number[] = [], T: number[] = [], I: number[] = [], row = HALFN * 2 + 1, mid = (o.z0 + o.z1) / 2, L = (o.z1 - o.z0) / 2;
  const side = curve([[0, 1 - o.tuck], [0.22, 1 - o.tuck * 0.22], [0.5, 1 - o.tuck * 0.30], [0.76, 1], [1, 1 - o.tuck * 0.35]]);
  for (let s = 0; s <= o.stations; s++) {
    const t = s / o.stations * 2 - 1, z = mid + L * (0.35 * t + 0.65 * Math.sin(t * Math.PI / 2)), w = o.half(z), top = o.top(z), hp = o.hump(z);
    const low = Math.min(o.low + 0.07 * clamp((Math.abs(z - mid) / L - 0.86) / 0.14, 0, 1), top - 0.02), sh = Math.max(low + 0.01, top + hp - Math.min(o.round, (top - low) * 0.5)), sec: [number, number, number][] = [];
    for (let j = 0; j <= SIDE; j++) { const v = j / SIDE; sec.push([w * (1 - o.lean * v) * side(v), lerp(low, sh, v), v]); }
    const xe = sec[SIDE][0], xi = xe * (1 - o.inset);
    for (let j = 1; j <= ROUND; j++) { const a = j / ROUND * Math.PI / 2; sec.push([xi + (xe - xi) * Math.cos(a), sh + (top + hp - sh) * Math.sin(a), 1 + j / ROUND]); }
    for (let j = 1; j <= DECK; j++) { const q = 1 - j / DECK; sec.push([xi * q, top + hp * q ** 3 + o.crown * w * (1 - q * q), 2 + j / DECK]); }
    for (let j = 0; j < row; j++) { const r = j <= HALFN, q = sec[r ? j : row - 1 - j]; P.push(r ? q[0] : -q[0], q[1], z); T.push(q[2], top); if (s < o.stations && j < row - 1) { const a = s * row + j; I.push(a, a + 1, a + row, a + 1, a + row + 1, a + row); } }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("aS", new THREE.Float32BufferAttribute(T, 2));
  g.setIndex(I); g.computeVertexNormals(); return g;
}
const blunt = (z0: number, z1: number, w: number, e: number) => (z: number) => { const m = (z0 + z1) / 2, t = Math.min(1, Math.abs(z - m) / ((z1 - z0) / 2)); return w * Math.pow(Math.max(0, 1 - Math.pow(t, e)), 1 / e); };

/* ---------- drawing on the body ---------- */
const f2 = (n: number) => n.toFixed(3);
const TOOLS = /* glsl */`
  float box2(vec2 p, vec2 c, vec2 h, float r){ vec2 d = abs(p - c) - h + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }
  float inside(float d){ float w = max(fwidth(d), 0.0005); return 1.0 - smoothstep(-w, w, d); }
  float seam(float d){ float w = max(fwidth(d), 0.0008); return (1.0 - smoothstep(0.0035, 0.0035 + w * 1.4, abs(d))) * clamp(0.006 / w, 0.25, 1.0); }
  vec3 cC; float cR, cM, cK; vec3 cE;
  void put(float k, vec3 c, float r, float m, float coat){ cC = mix(cC, c, k); cR = mix(cR, r, k); cM = mix(cM, m, k); cK = mix(cK, coat, k); cE *= 1.0 - k; }`;
const START = `vec3 p = vB; float sx = abs(p.x), t = vS.x, top = vS.y; vec2 sd = vec2(p.z, p.y), fr = vec2(sx, p.y); cC = diffuseColor.rgb; cR = 0.36; cM = 0.12; cK = 0.9; cE = vec3(0.0);
  vec3 BLK = vec3(0.012, 0.013, 0.015), TRIM = vec3(0.022, 0.023, 0.025), CHR = vec3(0.62, 0.64, 0.67);`;
const END = `if (!gl_FrontFacing) { cC = vec3(0.016); cR = 1.0; cM = 0.0; cK = 0.0; cE = vec3(0.0); } diffuseColor.rgb = cC;`;

interface Shape { L: number; W: number; R: number; tw: number; zf: number; zr: number; low: number; arch: number; e: number; round: number; inset: number; tuck: number; deck: Pts; cab: Pts; cw: number; ce: number; lean: number; cround: number; hump: number; roof: [number, number]; body: string; glass: string; cabin: string }
/* `body` draws on the lower part, `glass` returns how far a point is outside the window openings (below zero: glass). */
const SHAPES: Record<VehicleId, Shape> = {
  coupe: {
    L: 2.26, W: 0.945, R: 0.352, tw: 0.27, zf: -1.40, zr: 1.32, low: 0.17, arch: 0.405, e: 5.2, round: 0.13, inset: 0.20, tuck: 0.075, hump: 0.045,
    deck: [[-2.26, 0.60], [-2.12, 0.685], [-1.6, 0.775], [-0.7, 0.875], [0.4, 0.90], [1.3, 0.93], [1.9, 0.945], [2.16, 0.93], [2.26, 0.86]],
    cab: [[-0.74, 0.85], [-0.28, 1.08], [0.14, 1.25], [0.48, 1.295], [0.86, 1.275], [1.36, 1.14], [2.02, 0.93]], cw: 0.80, ce: 4, lean: 0.22, cround: 0.10, roof: [0.10, 1.02],
    body: /* glsl */`
      float door = box2(sd, vec2(0.24, 0.60), vec2(0.66, 0.36), 0.09); if (t < 1.6) put(seam(door) * step(p.y, 0.9), BLK, 0.8, 0.0, 0.0);
      put(inside(box2(sd, vec2(0.70, 0.735), vec2(0.105, 0.013), 0.012)), TRIM, 0.3, 0.5, 0.5);
      if (abs(p.z) < 1.9) put(inside(p.y - 0.235 - 0.03 * smoothstep(-0.9, 0.9, p.z)), TRIM, 0.6, 0.0, 0.0);
      put(inside(box2(vec2(p.z + (p.y - 0.5) * 0.35, p.y), vec2(-0.80, 0.50), vec2(0.035, 0.14), 0.03)) * step(p.z, 0.0), BLK, 0.6, 0.0, 0.0);
      if (t > 1.3 && p.z < -0.6) { put(seam(max(abs(sx - 0.60 - 0.05 * p.z) , 0.0)) * step(-2.0, p.z), BLK, 0.8, 0.0, 0.0); put(seam(p.z + 2.0 - sx * sx * 0.18) * step(sx, 0.70), BLK, 0.8, 0.0, 0.0); }
      if (p.z < -1.75) {
        vec2 q = vec2(sx, p.y - (sx - 0.66) * 0.16);
        put(inside(box2(fr, vec2(0.0, 0.335), vec2(0.47 , 0.085), 0.05)), BLK * (0.6 + 1.6 * step(0.5, fract(p.y * 32.0))), 0.45, 0.3, 0.0);
        put(inside(box2(q, vec2(0.735, 0.335), vec2(0.125, 0.075), 0.03)), BLK, 0.5, 0.0, 0.0);
        put(inside(p.y - 0.215), TRIM, 0.6, 0.0, 0.0);
        float lamp = box2(q, vec2(0.70, 0.575), vec2(0.185, 0.046), 0.040); put(inside(lamp - 0.008), BLK, 0.12, 0.2, 1.0);
        put(inside(min(length(q - vec2(0.63, 0.582)) - 0.026, length(q - vec2(0.715, 0.582)) - 0.026)), CHR, 0.1, 0.8, 1.0); cE += vec3(1.0, 0.95, 0.86) * uHead * 0.8 * inside(min(length(q - vec2(0.63, 0.582)) - 0.020, length(q - vec2(0.715, 0.582)) - 0.020));
        cE += vec3(0.9, 0.95, 1.0) * (0.9 + uHead * 0.6) * inside(box2(q, vec2(0.71, 0.541), vec2(0.150, 0.0055), 0.005));
      }
      if (p.z > 1.80) {
        float bar = box2(fr, vec2(0.0, 0.735 + sx * sx * 0.03), vec2(0.93, 0.042), 0.02); put(inside(bar - 0.010), BLK, 0.15, 0.1, 1.0); put(inside(bar), vec3(0.045, 0.002, 0.003), 0.12, 0.0, 1.0);
        cE += vec3(1.0, 0.045, 0.03) * uTail * inside(box2(fr, vec2(0.0, 0.735 + sx * sx * 0.03), vec2(0.92, 0.012), 0.01));
        cE += vec3(1.0, 0.045, 0.03) * uTail * 0.8 * inside(box2(fr, vec2(0.76, 0.755), vec2(0.13, 0.030), 0.01)) * step(0.35, fract(sx * 28.0));
        put(seam(box2(fr, vec2(0.0, 0.80), vec2(0.70, 0.17), 0.05)), BLK, 0.8, 0.0, 0.0);
        put(inside(box2(fr, vec2(0.0, 0.545), vec2(0.30, 0.080), 0.02)), TRIM, 0.5, 0.0, 0.2);
        put(inside(p.y - 0.385 - 0.03 * smoothstep(0.55, 0.75, sx)), BLK * (0.7 + 1.8 * step(0.86, fract(p.x * 7.5 + 0.43)) * step(sx, 0.5)), 0.5, 0.0, 0.0);
      }`,
    cabin: "p.z > -0.60 && p.z < 1.55 && sx < 0.66",
    glass: /* glsl */`
      float side = max(max(0.945 - p.y, p.y - (top - 0.060)), max(-0.42 - p.z, p.z - 1.36 + (p.y - 0.95) * 0.9)); side = max(side, 0.022 - abs(p.z - 0.86));
      float fw = max(max(p.z - 0.13, -0.70 - p.z), 1.72 - t), bw = max(max(0.98 - p.z, p.z - 1.80), 1.72 - t); float g = t < 1.35 ? side : min(fw, bw);`,
  },
  wagon: {
    L: 2.32, W: 0.965, R: 0.415, tw: 0.27, zf: -1.44, zr: 1.38, low: 0.42, arch: 0.50, e: 10, round: 0.085, inset: 0.10, tuck: 0.035, hump: 0.012,
    deck: [[-2.32, 1.04], [-2.22, 1.095], [-1.5, 1.13], [-0.85, 1.15], [1.0, 1.17], [2.2, 1.17], [2.32, 1.13]],
    cab: [[-1.0, 1.10], [-0.74, 1.42], [-0.50, 1.745], [-0.1, 1.83], [1.4, 1.83], [2.05, 1.80], [2.20, 1.55], [2.27, 1.12]], cw: 0.885, ce: 12, lean: 0.10, cround: 0.085, roof: [-0.50, 2.10],
    body: /* glsl */`
      float ring = min(length(sd - vec2(-1.44, 0.415)), length(sd - vec2(1.38, 0.415))) - 0.565; if (t < 1.0 && sx > 0.6) put(inside(ring), TRIM, 0.7, 0.0, 0.0);
      put(inside(p.y - 0.555), TRIM, 0.7, 0.0, 0.0);
      if (t < 1.7) { put(max(seam(box2(sd, vec2(-0.32, 0.86), vec2(0.50, 0.42), 0.05)), seam(box2(sd, vec2(0.60, 0.86), vec2(0.40, 0.42), 0.05))) * step(0.56, p.y) * (1.0 - inside(ring)), BLK, 0.8, 0.0, 0.0);
        put(inside(min(box2(sd, vec2(0.04, 1.02), vec2(0.085, 0.016), 0.015), box2(sd, vec2(0.86, 1.02), vec2(0.085, 0.016), 0.015))), TRIM, 0.4, 0.3, 0.3);
        put(seam(p.y - 0.70) * step(abs(p.z), 0.86), cC * 0.35, 0.7, 0.0, 0.2); }
      if (t > 1.2 && p.z < -0.8) { put(seam(sx - 0.72), BLK, 0.8, 0.0, 0.0); put(seam(p.z + 2.12) * step(sx, 0.72), BLK, 0.8, 0.0, 0.0); }
      if (p.z < -2.0) {
        put(inside(p.y - 0.66), TRIM, 0.7, 0.0, 0.0);
        put(inside(box2(fr, vec2(0.0, 0.865), vec2(0.90, 0.125), 0.05)), BLK, 0.35, 0.1, 0.6);
        put(inside(box2(fr, vec2(0.0, 0.865), vec2(0.50, 0.095), 0.03)) * step(0.5, fract(p.x * 11.0)), CHR * 0.35, 0.35, 0.8, 0.3);
        float c = length(fr - vec2(0.715, 0.87)); put(inside(c - 0.108), CHR * 0.75, 0.12, 0.7, 1.0); cE += vec3(0.95, 0.97, 1.0) * (1.0 + uHead * 0.6) * inside(abs(c - 0.094) - 0.009); cE += vec3(1.0, 0.94, 0.84) * uHead * 0.9 * inside(c - 0.050);
        put(inside(box2(fr, vec2(0.62, 0.55), vec2(0.07, 0.030), 0.02)), CHR, 0.15, 0.5, 1.0);
      }
      if (p.z > 2.0) {
        put(inside(p.y - 0.64), TRIM, 0.7, 0.0, 0.0); put(seam(box2(fr, vec2(0.0, 0.93), vec2(0.74, 0.27), 0.04)), BLK, 0.8, 0.0, 0.0);
        float l = box2(fr, vec2(0.845, 0.90), vec2(0.062, 0.165), 0.02); put(inside(l - 0.008), BLK, 0.2, 0.0, 1.0); put(inside(l), vec3(0.17, 0.005, 0.007), 0.12, 0.0, 1.0);
        cE += vec3(1.0, 0.045, 0.03) * uTail * inside(max(l + 0.012, -(l + 0.030)));
      }`,
    cabin: "p.z > -0.85 && p.z < 2.1 && sx < 0.78",
    glass: /* glsl */`
      float side = max(max(1.225 - p.y, p.y - (top - 0.105)), max(-0.70 - p.z + max(p.y - 1.22, 0.0) * 0.55, p.z - 2.02)); side = max(side, 0.030 - min(abs(p.z - 0.17), abs(p.z - 1.06)));
      float fw = max(max(p.z + 0.53, -0.96 - p.z), 1.70 - t), bw = max(max(2.125 - p.z, 1.24 - p.y), sx - 0.62); float g = t < 1.30 && p.z < 2.06 ? side : min(fw, bw);`,
  },
  bus: {
    L: 5.3, W: 1.25, R: 0.50, tw: 0.30, zf: -3.05, zr: 2.70, low: 0.32, arch: 0.60, e: 16, round: 0.06, inset: 0.05, tuck: 0.022, hump: 0,
    deck: [[-5.3, 1.22], [-5.2, 1.34], [5.2, 1.34], [5.3, 1.25]],
    cab: [[-5.27, 1.25], [-5.17, 2.2], [-4.98, 2.92], [-4.55, 3.08], [4.85, 3.08], [5.12, 2.96], [5.25, 1.3]], cw: 1.24, ce: 22, lean: 0.035, cround: 0.16, roof: [-4.9, 5.02],
    body: /* glsl */`
      put(inside(p.y - 0.44), TRIM, 0.7, 0.0, 0.0);
      if (abs(p.z) < 5.1) { vec2 uv = vec2((p.x > 0.0 ? -p.z + 1.75 : p.z + 2.10) / 3.6, (p.y - 0.60) / 0.60); if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) { float a = texture2D(uDecal, uv).a; put(a, vec3(0.012, 0.022, 0.060), 0.4, 0.0, 0.8); }
        put(inside(abs(p.y - 0.535) - 0.022), vec3(0.03, 0.13, 0.55), 0.4, 0.0, 0.8);
        put(max(seam(box2(sd, vec2(-4.42, 0.9), vec2(0.42, 0.55), 0.04)), seam(p.z + 4.42)) * step(p.x, 0.0), BLK, 0.8, 0.0, 0.0);
        put(seam(abs(mod(p.z + 0.4, 1.35) - 0.675) - 0.0) * step(p.y, 0.88) * step(abs(p.z + 0.2), 1.9), cC * 0.3, 0.8, 0.0, 0.0); }
      if (p.z < -5.0) {
        put(inside(box2(fr, vec2(0.0, 0.70), vec2(0.62, 0.10), 0.04)), BLK * (0.6 + 1.8 * step(0.5, fract(p.y * 18.0))), 0.5, 0.0, 0.2);
        float l = box2(fr, vec2(0.93, 0.80), vec2(0.21, 0.085), 0.07); put(inside(l - 0.01), BLK, 0.15, 0.0, 1.0); float c = min(length(fr - vec2(0.84, 0.80)), length(fr - vec2(1.01, 0.80))); put(inside(c - 0.060), CHR, 0.12, 0.7, 1.0);
        cE += vec3(1.0, 0.95, 0.86) * uHead * 0.9 * inside(c - 0.045); cE += vec3(0.95, 0.97, 1.0) * inside(abs(l + 0.010) - 0.005);
      }
      if (p.z > 5.0) {
        put(inside(box2(fr, vec2(0.0, 0.80), vec2(0.72, 0.24), 0.03)), BLK * (0.8 + 2.0 * step(0.55, fract(p.y * 14.0))), 0.6, 0.0, 0.0);
        float l = box2(fr, vec2(1.04, 0.86), vec2(0.075, 0.27), 0.04); put(inside(l), vec3(0.17, 0.005, 0.007), 0.12, 0.0, 1.0); cE += vec3(1.0, 0.045, 0.03) * uTail * inside(l + 0.028) * step(0.25, fract(p.y * 7.0));
      }`,
    cabin: "abs(p.z) < 5.15 && sx < 1.2",
    glass: /* glsl */`
      float side = max(max(1.50 - p.y, p.y - 2.72), max(-4.86 - p.z, p.z - 4.92)); side = max(side, 0.030 - abs(mod(p.z + 4.0, 1.49) - 0.745));
      float fw = max(max(p.z + 4.93, 1.38 - p.y), sx - 1.10), bw = max(max(5.06 - p.z, 1.75 - p.y), max(p.y - 2.72, sx - 0.95)); float g = min(fw, bw); if (sx > 1.0 && p.z > -4.95 && p.z < 5.06) g = side;`,
  },
};

function lettering(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d")!); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
const FACE = '700 %px "Space Grotesk", "Segoe UI", sans-serif', font = (n: number) => FACE.replace("%", String(n));

function wheel(r: number, w: number, m: { tyre: THREE.Material; rim: THREE.Material; dark: THREE.Material; disc: THREE.Material; red: THREE.Material }, spokes: number, heavy: boolean) {
  const spin = new THREE.Group(), still = new THREE.Group(), q = r * (heavy ? 0.60 : 0.70);
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, to = spin) => { const o = new THREE.Mesh(geo, mat); o.castShadow = to === spin; to.add(o); };
  const ring = (p: [number, number][], mat: THREE.Material, seg = 40) => { const g = new THREE.LatheGeometry(p.map(a => new THREE.Vector2(a[0], a[1])), seg); g.rotateZ(-Math.PI / 2); add(g, mat); };
  // Tyre with grooves, then the barrel of the rim. +x is the outer side.
  const tr: [number, number][] = [[q, -w * 0.46], [r * 0.90, -w * 0.5], [r * 0.975, -w * 0.45], [r, -w * 0.36]];
  for (const g of [-0.2, 0, 0.2]) tr.push([r, w * (g - 0.035)], [r * 0.975, w * (g - 0.03)], [r * 0.975, w * (g + 0.03)], [r, w * (g + 0.035)]);
  tr.push([r, w * 0.36], [r * 0.975, w * 0.45], [r * 0.90, w * 0.5], [q * 1.03, w * 0.47], [q, w * 0.44]); ring(tr, m.tyre, 48);
  ring([[q * 0.93, w * 0.40], [q * 0.99, w * 0.47], [q * 1.03, w * 0.47], [q * 1.02, w * 0.40]], m.rim); ring([[q * 0.96, -w * 0.45], [q * 0.93, w * 0.40]], m.dark);
  if (heavy) ring([[0, w * 0.20], [q * 0.35, w * 0.22], [q * 0.45, w * 0.12], [q * 0.96, w * 0.16]], m.rim);
  // Spokes: thin at the edge, thick at the hub, dished inwards.
  const n = heavy ? 10 : spokes;
  for (let i = 0; i < n; i++) {
    if (heavy) { const b = new THREE.CylinderGeometry(r * 0.03, r * 0.03, 0.03, 8); b.rotateZ(-Math.PI / 2); b.translate(w * 0.24, r * 0.27, 0); b.rotateX(i / n * Math.PI * 2); add(b, m.rim); continue; }
    for (const s of [-1, 1]) {
      const sh = new THREE.Shape(); sh.moveTo(-0.017, q * 0.12); sh.lineTo(0.017, q * 0.12); sh.lineTo(0.0105 + s * q * 0.085, q * 0.97); sh.lineTo(-0.0105 + s * q * 0.085, q * 0.97); sh.closePath();
      const g = new THREE.ExtrudeGeometry(sh, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.004, bevelSegments: 1, steps: 1 }); g.rotateY(Math.PI / 2);
      const P = g.attributes.position; for (let k = 0; k < P.count; k++) P.setX(k, P.getX(k) + w * (0.24 + 0.17 * (P.getY(k) / q) ** 2)); g.computeVertexNormals(); g.rotateX(i / n * Math.PI * 2); add(g, m.rim);
    }
  }
  ring([[0, w * 0.36], [q * 0.12, w * 0.35], [q * 0.17, w * 0.28], [q * 0.17, w * 0.1]], m.rim, 20);
  if (!heavy) {
    const d = new THREE.CylinderGeometry(q * 0.80, q * 0.80, 0.02, 36); d.rotateZ(Math.PI / 2); d.translate(w * 0.06, 0, 0); add(d, m.disc);
    const cal = new THREE.TorusGeometry(q * 0.66, q * 0.13, 6, 10, 1.0); cal.rotateY(Math.PI / 2); cal.rotateX(0.5); cal.scale(1.2, 1, 1); cal.translate(w * 0.10, 0, 0); add(cal, m.red, still);
  }
  const back = new THREE.CircleGeometry(q * 0.95, 24); back.rotateY(Math.PI / 2); back.translate(-w * 0.1, 0, 0); add(back, m.dark);
  return { spin, still };
}

/* Join the fixed parts that share a plain material, so the car is drawn in a few steps and not a hundred. */
function join(g: THREE.Group, keep: Set<THREE.Object3D>) {
  const sets = new Map<string, THREE.Mesh[]>();
  for (const o of g.children) if (o instanceof THREE.Mesh && !keep.has(o) && !(o.material as THREE.MeshStandardMaterial).map && !o.geometry.attributes.aS && !o.children.length) { const k = (o.material as THREE.Material).uuid + o.castShadow; sets.set(k, [...(sets.get(k) || []), o]); }
  for (const l of sets.values()) {
    if (l.length < 2) continue;
    const parts = l.map(o => { o.updateMatrix(); const q = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); for (const a of Object.keys(q.attributes)) if (a !== "position" && a !== "normal") q.deleteAttribute(a); q.clearGroups(); return q.applyMatrix4(o.matrix); });
    const m = new THREE.Mesh(mergeGeometries(parts), l[0].material); m.castShadow = l[0].castShadow; m.receiveShadow = l[0].receiveShadow;
    for (const o of l) { g.remove(o); o.geometry.dispose(); } for (const p of parts) p.dispose(); g.add(m);
  }
}

export class Vehicle {
  readonly group = new THREE.Group();       // position and slope
  private body = new THREE.Group();         // leans on its springs
  private wheels: { hub: THREE.Group; spin: THREE.Group; front: boolean; r: number; dir: number }[] = [];
  private u = { uTail: { value: 0.3 }, uHead: { value: 0 }, uDecal: { value: null as THREE.Texture | null } };
  private paints: THREE.MeshPhysicalMaterial[] = [];
  private lamp = new THREE.SpotLight(0xffe9c8, 0, 130, 0.52, 0.75, 1.15);
  private rimWheel: THREE.Object3D | null = null;
  private mirror: THREE.MeshStandardMaterial;
  readonly spec: Spec; private pitch = 0; private roll = 0; private textures: THREE.Texture[] = [];

  constructor(readonly id: VehicleId, color: string) {
    this.spec = SPECS[id]; const D = SHAPES[id], bus = id === "bus";
    const std = (c: number, roughness: number, metalness = 0, more: THREE.MeshStandardMaterialParameters = {}) => patch(new THREE.MeshStandardMaterial({ color: c, roughness, metalness, ...more }), { key: "std" });
    const dark = std(0x0c0d0f, 0.8), well = std(0x070809, 1, 0, { side: THREE.DoubleSide }), rim = std(id === "coupe" ? 0x8d949c : 0xb4b9bf, 0.26, 0.9), leather = std(id === "coupe" ? 0x4a2c1c : bus ? 0x24406e : 0x3c3a36, 0.75), skinTone = std(0x9a6a4a, 0.7), shirt = std(0x2c4a7c, 0.9), hair = std(0x15100d, 0.9);
    const wm = { tyre: std(0x141516, 0.92), rim, dark: std(0x08090a, 0.9, 0, { side: THREE.DoubleSide }), disc: std(0x6d7276, 0.4, 0.8), red: std(0xa81410, 0.5) };
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, cast = true) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = cast; o.receiveShadow = true; this.body.add(o); return o; };
    const rb = (w: number, h: number, d: number, r: number, m: THREE.Material, x: number, y: number, z: number, cast = false) => add(new RoundedBoxGeometry(w, h, d, 3, r), m, x, y, z, cast);
    const own = (t: THREE.Texture) => { this.textures.push(t); return t; };
    this.u.uDecal.value = own(lettering(1024, 170, g => { g.fillStyle = "#fff"; g.textBaseline = "middle"; g.font = font(118); g.fillText("Evolvora", 6, 78, 640); g.font = font(44); g.fillText("Technologies", 600, 62, 410); g.fillText("evolvoratech.com", 600, 116, 410); }));

    // The painted skin. `part` 0 is the lower body, 1 the cabin.
    const painted = (part: 0 | 1) => {
      const m = new THREE.MeshPhysicalMaterial({ color, roughness: 0.36, metalness: 0.12, clearcoat: 1, clearcoatRoughness: 0.045, envMapIntensity: 0.7, side: THREE.DoubleSide });
      const cut = part ? `${D.glass} put(inside(g - 0.020), TRIM, 0.35, 0.0, 0.6); if (g < 0.0) discard;${id === "coupe" ? "put(seam(abs(p.z - 0.86)) * step(t, 1.3), BLK, 0.8, 0.0, 0.0);" : ""}`
        : `if (sx > ${f2(D.W * 0.55)} && min(length(sd - vec2(${f2(D.zf)}, ${f2(D.R)})), length(sd - vec2(${f2(D.zr)}, ${f2(D.R)}))) < ${f2(D.arch)}) discard; ${D.body} if (t > 1.9 && ${D.cabin}) { cC = vec3(0.012); cR = 1.0; cK = 0.0; }`;
      patch(m, { key: `paint-${id}-${part}`, vars: "varying vec3 vB; varying vec2 vS;", vertexHead: "attribute vec2 aS;", vertex: "vB = position; vS = aS;",
        head: `uniform float uTail, uHead; uniform sampler2D uDecal; ${TOOLS}`, color: `{ ${START} ${cut} ${END} }`, rough: "roughnessFactor = cR;", glow: "outgoingLight += cE;" });
      const hook = m.onBeforeCompile;
      m.onBeforeCompile = (s, r) => { hook.call(m, s, r); Object.assign(s.uniforms, this.u); s.fragmentShader = s.fragmentShader.replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = cM;").replace("#include <lights_physical_fragment>", "#include <lights_physical_fragment>\nmaterial.clearcoat *= cK;"); };
      m.shadowSide = THREE.DoubleSide; this.paints.push(m); return m;
    };
    const plan = blunt(-D.L, D.L, D.W, D.e), deck = curve(D.deck), near = (z: number, c: number) => Math.exp(-(((z - c) / D.arch / 1.25) ** 4));
    const flare = (z: number) => 1 + (bus ? 0 : 0.030) * (near(z, D.zf) + 1.3 * near(z, D.zr)) - (id === "coupe" ? 0.035 * Math.exp(-((z / 0.62) ** 2)) : 0);
    add(skin({ z0: -D.L, z1: D.L, stations: 120, low: D.low, top: deck, half: z => plan(z) * flare(z), hump: z => D.hump * (near(z, D.zf) + near(z, D.zr)), lean: 0.02, tuck: D.tuck, crown: bus ? 0.01 : 0.035, round: D.round, inset: D.inset }), painted(0));
    const c0 = D.cab[0][0], c1 = D.cab[D.cab.length - 1][0], cp = blunt(c0 - 0.10, c1 + 0.10, D.cw, D.ce);
    const cg = skin({ z0: c0, z1: c1, stations: 100, low: D.deck[Math.floor(D.deck.length / 2)][1] - 0.12, top: curve(D.cab), half: cp, hump: () => 0, lean: D.lean, tuck: 0.012, crown: 0.045, round: D.cround, inset: 0.15 });
    add(cg, painted(1));
    const glass = patch(new THREE.MeshPhysicalMaterial({ color: 0x05080a, roughness: 0.04, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, transparent: true, opacity: bus ? 0.62 : 0.55, depthWrite: false, envMapIntensity: 0.9 }), { key: `glass-${id}`, vars: "varying vec3 vB; varying vec2 vS;", vertexHead: "attribute vec2 aS;", vertex: "vB = position; vS = aS;", color: `{ vec3 p = vB; float sx = abs(p.x), t = vS.x, top = vS.y; ${D.glass} if (g > 0.004) discard; }` });
    const gm = add(cg, glass, 0, 0, 0, false); gm.renderOrder = 5;

    // Inside: seats, dashboard, steering wheel and a driver (right-hand drive, as in Pakistan).
    const belt = deck(0), seat = (x: number, z: number) => { rb(0.46, 0.58, 0.13, 0.055, leather, x, belt - 0.02, z).rotation.x = 0.14; rb(0.25, 0.15, 0.09, 0.04, leather, x, belt + (id === "wagon" ? 0.40 : 0.29), z + 0.05); };
    const person = (x: number, z: number, y: number) => { rb(0.42, 0.50, 0.22, 0.10, shirt, x, y, z); const h = add(new THREE.SphereGeometry(0.105, 18, 14), skinTone, x, y + 0.385, z - 0.01, false); h.scale.set(0.88, 1.12, 1); const hr = add(new THREE.SphereGeometry(0.113, 18, 12, 0, 6.3, 0, 1.55), hair, x, y + 0.405, z + 0.012, false); hr.scale.set(0.9, 1.08, 1); };
    const wheelAt = (x: number, y: number, z: number, r: number) => { const o = add(new THREE.TorusGeometry(r, 0.014, 8, 28), dark, x, y, z, false); o.rotation.x = -0.35; this.rimWheel = o; };
    if (bus) {
      for (let z = -3.6; z < 4.7; z += 0.82) for (const x of [-0.82, -0.40, 0.40, 0.82]) rb(0.38, 0.72, 0.12, 0.05, leather, x, 1.55, z).rotation.x = 0.12;
      person(0.62, -4.45, 1.68); wheelAt(0.62, 1.66, -4.82, 0.22); rb(2.1, 0.20, 0.30, 0.08, dark, 0, 1.38, -4.98);
      const sg = own(lettering(1024, 128, g => { g.fillStyle = "#0b0b0c"; g.fillRect(0, 0, 1024, 128); g.fillStyle = "#ffb52e"; g.font = font(84); g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("EVOLVORA TOUR", 512, 68, 960); }));
      const sign = add(new THREE.PlaneGeometry(1.7, 0.21), patch(new THREE.MeshBasicMaterial({ map: sg }), { key: "basicmap" }), 0, 2.70, -4.93, false); sign.rotation.set(0.12, Math.PI, 0, "YXZ");
    } else {
      const z = id === "coupe" ? 0.42 : 0.10; for (const x of [-0.36, 0.36]) seat(x, z); if (id === "wagon") for (const x of [-0.42, 0, 0.42]) seat(x, 0.98); else for (const x of [-0.3, 0.3]) rb(0.44, 0.34, 0.12, 0.05, leather, x, belt - 0.02, 1.08).rotation.x = 0.35;
      person(0.36, z - 0.16, belt - (id === "coupe" ? 0.20 : -0.02)); wheelAt(0.36, belt + 0.07, z - 0.58, 0.17); rb(D.cw * 1.55, 0.13, 0.34, 0.05, dark, 0, belt - 0.005, z - 0.80);
    }

    // Outside details.
    const plateMap = own(lettering(512, 116, g => { g.fillStyle = "#eceae0"; g.fillRect(0, 0, 512, 116); g.strokeStyle = "#15181c"; g.lineWidth = 6; g.strokeRect(6, 6, 500, 104); g.fillStyle = "#15181c"; g.font = font(78); g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("EVOLVORA", 256, 62, 470); }));
    const plate = patch(new THREE.MeshStandardMaterial({ map: plateMap, roughness: 0.5 }), { key: "stdmap" }), py = { coupe: [0.545, 0.335], wagon: [0.555, 0.585], bus: [0.48, 0.50] }[id];
    for (const [z, y, turn] of [[D.L + 0.012, py[0], 0], [-D.L - 0.012, py[1], Math.PI]]) { rb(0.50, 0.118, 0.016, 0.006, dark, id === "wagon" && !turn ? -0.52 : 0, y, z - (turn ? -0.006 : 0.006)); add(new THREE.PlaneGeometry(0.48, 0.105), plate, id === "wagon" && !turn ? -0.52 : 0, y, z + (turn ? -0.004 : 0.004), false).rotation.y = turn; }
    // Small brand mark on the tail.
    const markMap = own(lettering(256, 256, g => { const gr = g.createLinearGradient(20, 20, 230, 230); gr.addColorStop(0, "#7dd3fc"); gr.addColorStop(0.45, "#3b82f6"); gr.addColorStop(1, "#2f4fd8"); g.fillStyle = gr; g.scale(2.13, 2.13); for (const p of ["M48 10 L16 60 L48 110 L70 110 L44 63 L44 57 L70 10 Z", "M50 10 H112 L92 42 H30 Z", "M54 46 H104 L84 78 H34 Z", "M50 78 H112 L92 110 H30 Z"]) g.fill(new Path2D(p)); }));
    const mark = patch(new THREE.MeshStandardMaterial({ map: markMap, transparent: true, roughness: 0.3, metalness: 0.3, polygonOffset: true, polygonOffsetFactor: -4 }), { key: "stdmap" });
    if (id !== "wagon") add(new THREE.PlaneGeometry(bus ? 0.42 : 0.115, bus ? 0.42 : 0.115), mark, 0, bus ? 1.40 : 0.842, D.L + (bus ? 0.02 : 0.006), false);
    const mirrorPaint = std(0xffffff, 0.35, 0.1); mirrorPaint.color.set(color); this.mirror = mirrorPaint;
    for (const s of [-1, 1]) {
      if (bus) { rb(0.05, 0.44, 0.22, 0.02, dark, s * (D.W + 0.24), 2.22, -5.28); rb(0.30, 0.05, 0.05, 0.02, dark, s * (D.W + 0.10), 2.46, -5.22); }
      else {
        const mz = id === "coupe" ? -0.36 : -0.70, my = deck(mz) + (id === "coupe" ? 0.12 : 0.19), mx = D.W + (id === "coupe" ? 0.04 : 0.09), k = id === "wagon" ? 1.35 : 1;
        const m = rb(0.19 * k, 0.115 * k, 0.09, 0.043, mirrorPaint, s * mx, my, mz, true); m.rotation.y = -s * 0.18; rb(0.16 * k, 0.09 * k, 0.012, 0.005, std(0x9fb2c0, 0.05, 1), s * mx, my, mz + 0.046).rotation.y = -s * 0.18; rb(0.16, 0.022, 0.05, 0.01, dark, s * (mx - 0.13), my - 0.045 * k, mz);
      }
      if (id === "coupe") for (const dx of [0.52, 0.63]) { const e = new THREE.CylinderGeometry(0.042, 0.042, 0.14, 20, 1, true); e.rotateX(Math.PI / 2); add(e, std(0xb9bec4, 0.25, 0.9, { side: THREE.DoubleSide }), s * dx, 0.29, D.L - 0.055); }
      if (id === "wagon") { rb(0.045, 0.05, 2.1, 0.02, dark, s * 0.64, 1.895, 0.75, true); rb(0.12, 0.05, 1.75, 0.02, dark, s * (D.W + 0.03), 0.40, -0.03, true); }
    }
    if (id === "coupe") { const lip = rb(1.46, 0.022, 0.13, 0.010, dark, 0, 0.972, 2.10, true); lip.rotation.x = 0.20; rb(1.30, 0.02, 0.16, 0.008, dark, 0, 0.175, -2.13, true); }
    if (id === "wagon") {
      const sp = wheel(0.36, 0.22, wm, 6, false); sp.spin.rotation.y = -Math.PI / 2; sp.spin.position.set(0.10, 1.02, D.L + 0.10); this.body.add(sp.spin);
      for (const z of [0.0, 0.5, 1.0, 1.5]) rb(1.28, 0.03, 0.06, 0.012, dark, 0, 1.915, z, true);
      for (const x of [-0.45, -0.15, 0.15, 0.45]) { const l = new THREE.CylinderGeometry(0.075, 0.075, 0.06, 18); l.rotateX(Math.PI / 2); add(l, dark, x, 1.93, -0.32); const f = new THREE.CircleGeometry(0.063, 18); f.rotateY(Math.PI); add(f, std(0xdfe6ea, 0.1, 0.6), x, 1.93, -0.352, false); }
    }

    // A soft shadow right under the car, the floor, and the inner wheel arches.
    const soft = own(lettering(64, 64, g => { const r = g.createRadialGradient(32, 32, 6, 32, 32, 32); r.addColorStop(0, "rgba(0,0,0,.74)"); r.addColorStop(0.6, "rgba(0,0,0,.52)"); r.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = r; g.fillRect(0, 0, 64, 64); }));
    const sg = new THREE.PlaneGeometry(D.W * 2.7, D.L * 2.45); sg.rotateX(-Math.PI / 2);
    const under = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ map: soft, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })); under.position.y = 0.035; this.group.add(under);
    add(new THREE.BoxGeometry(D.W * 1.12, 0.30, D.L * 1.86), dark, 0, D.low + 0.20, 0);
    for (const z of [-1, 1]) add(new THREE.BoxGeometry(D.W * 1.84, 0.16, 0.06), dark, 0, D.low + 0.13, z < 0 ? D.zf + D.arch + 0.02 : D.zr - D.arch - 0.02);
    for (const z of [D.zf, D.zr]) for (const s of [-1, 1]) {
      const r = D.arch * 1.004, half = new THREE.CylinderGeometry(r, r, 0.44, 32, 1, true, -Math.PI / 2, Math.PI); half.rotateX(-Math.PI / 2); half.rotateY(Math.PI / 2); add(half, well, s * (D.W - 0.235), D.R, z);
      const back = new THREE.CircleGeometry(r, 28, 0, Math.PI); back.rotateY(Math.PI / 2); add(back, well, s * (D.W - 0.45), D.R + 0.02, z);
      const w = wheel(D.R, D.tw, wm, 5, bus), hub = new THREE.Group(), face = new THREE.Group(); face.rotation.y = s > 0 ? 0 : Math.PI; face.add(w.spin, w.still);
      hub.position.set(s * (D.W - D.tw / 2 - (bus ? 0.03 : 0.004)), D.R, z); hub.add(face); this.group.add(hub); this.wheels.push({ hub, spin: w.spin, front: z === D.zf, r: D.R, dir: s });
    }
    this.lamp.position.set(0, bus ? 0.9 : 0.75, -D.L + 0.1); this.lamp.target.position.set(0, -1.2, -D.L - 26);
    join(this.body, new Set(this.rimWheel ? [this.rimWheel] : [])); for (const w of this.wheels) join(w.spin, new Set());
    this.body.add(this.lamp, this.lamp.target); this.group.add(this.body);
  }
  setColor(c: string) { for (const m of this.paints) m.color.set(c); this.mirror.color.set(c); }

  update(dt: number, s: { speed: number; steer: number; along: number; side: number; braking: boolean; night: number; bump: number }) {
    const e = 1 - Math.exp(-dt * 7);
    this.pitch += (clamp(s.along * 0.0042 * (this.spec.roll / 0.010) ** 0.5, -0.05, 0.05) - this.pitch) * e;
    this.roll += (clamp(s.side * this.spec.roll * 0.55, -0.09, 0.09) - this.roll) * e;
    this.body.rotation.set(this.pitch, 0, this.roll); this.body.position.y = s.bump;
    for (const w of this.wheels) { if (w.front) w.hub.rotation.y = -s.steer; w.spin.rotation.x -= w.dir * s.speed * dt / w.r; }
    if (this.rimWheel) this.rimWheel.rotation.z = -s.steer * 3;
    this.u.uTail.value = s.braking ? 3.2 : 0.35 + s.night * 1.0; this.u.uHead.value = s.night * 5; this.lamp.intensity = s.night * 420;
  }
  dispose() {
    this.group.removeFromParent(); this.lamp.dispose(); for (const t of this.textures) t.dispose();
    this.group.traverse(o => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
  }
}
