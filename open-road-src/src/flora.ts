import * as THREE from "three";
import { Noise, rng } from "./noise";
import { patch } from "./shared";

/* Trees, bushes, rocks and grass, all made in code (no model files). */

/* Left half: a clump of leaves. Right half: a pine branch. A solid spot in the corner for trunks. */
function leafTexture() {
  const c = document.createElement("canvas"); c.width = 512; c.height = 256;
  const g = c.getContext("2d")!, r = rng(5);
  for (let i = 0; i < 330; i++) {
    const a = r() * 6.283, d = Math.sqrt(r()) * (72 + 44 * Math.abs(Math.sin(a * 2.5 + 1))), v = 135 + r() * 120 | 0;
    g.save(); g.translate(128 + Math.cos(a) * d, 128 + Math.sin(a) * d); g.rotate(r() * 6.283);
    g.fillStyle = `rgb(${v},${v},${v})`; g.beginPath(); g.ellipse(0, 0, 4.5 + r() * 5, 2.4 + r() * 2.4, 0, 0, 6.283); g.fill(); g.restore();
  }
  // Branch: the stem runs from the top (at the trunk) to the bottom (the tip).
  for (let y = 6; y < 248; y += 3) {
    const w = 104 * Math.sin(Math.min(1, (y + 14) / 100) * 1.57) * (1 - (y / 262) ** 2.2) + 5;
    for (const s of [-1, 1]) {
      const v = 120 + r() * 130 | 0, l = w * (0.72 + r() * 0.35);
      g.strokeStyle = `rgb(${v},${v},${v})`; g.lineWidth = 5;
      g.beginPath(); g.moveTo(384, y); g.quadraticCurveTo(384 + s * l * 0.5, y + 3, 384 + s * l, y + l * 0.34); g.stroke();
    }
  }
  g.fillStyle = "#fff"; g.fillRect(0, 0, 14, 14);
  const t = new THREE.CanvasTexture(c); t.anisotropy = 4; t.generateMipmaps = true;
  return t;
}

/* Collects triangles. Colour: r = shade, g = kind (0 trunk, 0.5 leaf, 1 needle). */
class Build {
  p: number[] = []; n: number[] = []; u: number[] = []; c: number[] = []; i: number[] = [];
  quad(o: THREE.Vector3, ax: THREE.Vector3, ay: THREE.Vector3, nrm: THREE.Vector3[], uv: number[], shade: number, kind: number) {
    const b = this.p.length / 3;
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([x, y], k) => {
      this.p.push(o.x + ax.x * x + ay.x * y, o.y + ax.y * x + ay.y * y, o.z + ax.z * x + ay.z * y);
      this.n.push(nrm[k].x, nrm[k].y, nrm[k].z);
      this.u.push(x < 0 ? uv[0] : uv[2], y < 0 ? uv[1] : uv[3]); this.c.push(shade, kind, 0);
    });
    this.i.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  add(g: THREE.BufferGeometry, shade: (x: number, y: number, z: number) => number, kind: number) {
    const b = this.p.length / 3, P = g.attributes.position, N = g.attributes.normal;
    for (let k = 0; k < P.count; k++) {
      this.p.push(P.getX(k), P.getY(k), P.getZ(k)); this.n.push(N.getX(k), N.getY(k), N.getZ(k));
      this.u.push(0.01, 0.985); this.c.push(shade(P.getX(k), P.getY(k), P.getZ(k)), kind, 0);
    }
    if (g.index) for (let k = 0; k < g.index.count; k++) this.i.push(b + g.index.getX(k)); else for (let k = 0; k < P.count; k++) this.i.push(b + k);
  }
  done() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i); return g;
  }
}
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const trunk = (r0: number, r1: number, h: number, y = 0, seg = 6) => { const g = new THREE.CylinderGeometry(r1, r0, h, seg, 1, true); g.translate(0, y + h / 2 - 0.3, 0); return g; };

function blob(radius: number, squash: number, seed: number, detail: number, rough = 0.28) {
  const g = new THREE.IcosahedronGeometry(radius, detail), P = g.attributes.position, n = new Noise(seed);
  const N = new Float32Array(P.count * 3);
  for (let i = 0; i < P.count; i++) {
    const v = V(P.getX(i), P.getY(i), P.getZ(i)).normalize();
    const k = radius * (1 + rough * (n.n(v.x * 1.9 + 5, v.y * 1.9 + v.z * 1.7) + 0.4 * n.n(v.x * 5, v.z * 5 + v.y * 4)));
    P.setXYZ(i, v.x * k, v.y * k * squash, v.z * k); N.set([v.x, v.y, v.z], i * 3);
  }
  g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  return g;
}

function broadleaf(seed: number, cards: number, clumps: [number, number, number, number][], stem: number) {
  const b = new Build(), r = rng(seed);
  if (stem) {
    b.add(trunk(0.3, 0.17, stem), () => 0.8, 0);
    for (const [x, y, z] of clumps.slice(0, 4)) {
      const g = new THREE.CylinderGeometry(0.05, 0.12, 1, 4, 1, true), from = V(0, stem * 0.72, 0), to = V(x, y, z);
      g.scale(1, from.distanceTo(to), 1);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), to.clone().sub(from).normalize()));
      g.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2); b.add(g, () => 0.6, 0);
    }
  }
  const top = Math.max(...clumps.map(c => c[1] + c[3])), low = Math.min(...clumps.map(c => c[1] - c[3]));
  const mid = V(0, (top + low) / 2 - (top - low) * 0.15, 0), total = clumps.reduce((s, c) => s + c[3] ** 2, 0);
  for (const [cx, cy, cz, cr] of clumps) {
    for (let i = 0, n = Math.round(cards * cr * cr / total); i < n; i++) {
      const y = r() * 1.75 - 0.75, a = r() * 6.283, q = Math.sqrt(Math.max(0, 1 - y * y));
      const o = V(cx + Math.cos(a) * q * cr * 0.82, cy + y * cr * 0.72, cz + Math.sin(a) * q * cr * 0.82);
      const face = V(Math.cos(a) * q + r() - 0.5, y + r() * 0.8 - 0.2, Math.sin(a) * q + r() - 0.5).normalize();
      const size = cr * (0.44 + r() * 0.22), ax = V(0, 1, 0).cross(face).normalize().applyAxisAngle(face, r() * 6.283).multiplyScalar(size), ay = face.clone().cross(ax);
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => o.clone().addScaledVector(ax, u).addScaledVector(ay, v).sub(mid).normalize());
      b.quad(o, ax, ay, corners, [0.03, 0.03, 0.47, 0.94], 0.5 + 0.5 * (o.y - low) / (top - low), 0.5);
    }
  }
  return b.done();
}

function conifer(h: number, tiers: number, per: number, width: number) {
  const b = new Build(), r = rng(9);
  b.add(trunk(0.24, 0.06, h * 0.9), () => 0.55, 0);
  for (let t = 0; t < tiers; t++) {
    const k = t / (tiers - 1), y = h * (0.13 + 0.80 * k), len = width * (1 - k * 0.86) * (0.92 + r() * 0.16), n = Math.max(3, Math.round(per * (1 - k * 0.45)));
    for (let i = 0; i < n; i++) {
      const a = (i + r() * 0.5) / n * 6.283 + t * 1.1, out = V(Math.cos(a), 0, Math.sin(a)), droop = 0.40 + 0.18 * (1 - k);
      const dir = V(out.x, -droop, out.z).normalize(), across = V(-out.z, 0, out.x);
      const o = V(0, y + 0.25, 0).addScaledVector(dir, len * 0.5);
      const nt = V(out.x * 0.25, 1, out.z * 0.25).normalize(), nb = V(out.x, 0.55, out.z).normalize();
      b.quad(o, across.multiplyScalar(len * 0.66), dir.multiplyScalar(-len * 0.52), [nb, nb, nt, nt], [0.53, 0.02, 0.97, 0.98], 0.42 + 0.58 * k, 1);
    }
  }
  return b.done();
}

function farBroad(clumps: [number, number, number, number][]) {
  const b = new Build(); b.add(trunk(0.3, 0.2, 2.6, 0, 4), () => 0.7, 0);
  const lo = Math.min(...clumps.map(c => c[1] - c[3])), hi = Math.max(...clumps.map(c => c[1] + c[3]));
  clumps.slice(0, 3).forEach(([x, y, z, q], i) => { const g = blob(q * 1.05, 0.82, 3 + i, 1); g.translate(x, y, z); b.add(g, (_x, yy) => 0.45 + 0.42 * (yy - lo) / (hi - lo), 0.5); });
  return b.done();
}
function farPine(h: number, w: number) {
  const b = new Build();
  for (let i = 0; i < 3; i++) { const g = new THREE.ConeGeometry(w * (0.86 - i * 0.24), h * 0.46, 6, 1, true); g.translate(0, h * (0.32 + i * 0.235), 0); b.add(g, (_x, y) => 0.35 + 0.5 * y / h, 1); }
  return b.done();
}
function cactus() {
  const b = new Build(), cap = (r: number, l: number, x: number, y: number, z = 0) => { const g = new THREE.CapsuleGeometry(r, l, 4, 9); g.translate(x, y, z); b.add(g, (_a, yy) => 0.75 + yy * 0.05, 1); };
  cap(0.24, 3.4, 0, 1.7); cap(0.15, 1.1, 0.75, 2.3); cap(0.15, 0.9, -0.7, 1.9);
  for (const [x, y] of [[0.4, 1.7], [-0.36, 1.4]]) { const g = new THREE.CapsuleGeometry(0.14, 0.6, 3, 8); g.rotateZ(Math.PI / 2); g.translate(x, y, 0); b.add(g, () => 0.8, 1); }
  return b.done();
}

const OAK: [number, number, number, number][] = [[0, 5.3, 0, 2.3], [1.5, 4.3, 0.5, 1.7], [-1.4, 4.5, 0.7, 1.7], [0.2, 4.2, -1.5, 1.7], [0.3, 6.6, 0.2, 1.4]];
const BIRCH: [number, number, number, number][] = [[0, 4.6, 0, 1.5], [0.4, 6.1, 0.2, 1.35], [-0.3, 7.4, -0.1, 1.0], [0.7, 3.8, -0.6, 1.1]];
const BUSH: [number, number, number, number][] = [[0, 0.55, 0, 0.95], [0.8, 0.45, 0.3, 0.7], [-0.6, 0.4, 0.5, 0.7]];

export interface Species { near: THREE.BufferGeometry; far: THREE.BufferGeometry }

export class Flora {
  readonly card: THREE.Material; readonly solid: THREE.Material; readonly depth: THREE.Material; readonly rockMat: THREE.Material;
  readonly oak: Species = { near: broadleaf(1, 120, OAK, 3.6), far: farBroad(OAK) };
  readonly birch: Species = { near: broadleaf(2, 92, BIRCH, 5.2), far: farBroad(BIRCH) };
  readonly bush: Species = { near: broadleaf(3, 40, BUSH, 0), far: farBroad(BUSH.map(([x, y, z, r]) => [x, y, z, r] as [number, number, number, number])) };
  readonly pine: Species = { near: conifer(9.5, 13, 9, 2.6), far: farPine(9.5, 2.3) };
  readonly cypress: Species = { near: conifer(8.5, 15, 8, 1.35), far: farPine(8.5, 1.25) };
  readonly cactus: Species = (() => { const g = cactus(); return { near: g, far: g }; })();
  readonly rock: Species = (() => { const g = blob(0.8, 0.7, 21, 2, 0.5); g.computeVertexNormals(); return { near: g, far: g }; })();
  readonly blades: THREE.BufferGeometry;

  constructor() {
    const map = leafTexture();
    const vars = "varying vec3 vLeaf;";
    const vertex = `
      { vec2 at = vec2(0.0);
      #ifdef USE_INSTANCING
        at = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
      #endif
      vLeaf = vec3(color.r, color.g, fract(sin(dot(floor(at * 4.0), vec2(12.9898, 78.233)) * 0.01) * 43758.5453));
      float sway = smoothstep(1.0, 8.0, position.y) * 0.10;
      transformed.x += sin(uTime * 1.4 + at.x * 0.13 + position.y * 0.5) * sway; transformed.z += cos(uTime * 1.1 + at.y * 0.17) * sway; }`;
    const head = "uniform vec3 uLeafA, uLeafB, uNeedle; uniform float uSnow;";
    const color = `
      { float shade = 0.50 + 0.66 * vLeaf.r; vec3 lc = vec3(0.17, 0.125, 0.085);
      if (vLeaf.g > 0.75) lc = uNeedle * (0.8 + 0.5 * vLeaf.b); else if (vLeaf.g > 0.25) lc = mix(uLeafA, uLeafB, vLeaf.b) * (0.8 + 0.3 * fract(vLeaf.b * 7.0));
      if (vLeaf.g > 0.25) lc = mix(lc, vec3(0.78, 0.83, 0.9), uSnow * smoothstep(0.35, 0.95, vLeaf.r) * 0.62);
      diffuseColor.rgb = lc * shade * mix(1.0, diffuseColor.r * 1.35, step(0.25, vLeaf.g)); }`;
    const opts = { vars, head, color, vertex, vertexHead: "uniform float uTime;\n#ifndef USE_COLOR\nattribute vec3 color;\n#endif", leafy: true };
    this.card = patch(new THREE.MeshLambertMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide }), { key: "card", ...opts });
    this.solid = patch(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), { key: "leafsolid", ...opts });
    this.depth = new THREE.MeshDepthMaterial({ map, alphaTest: 0.42, depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
    this.rockMat = patch(new THREE.MeshLambertMaterial(), { key: "rock", head: "uniform vec3 uR1, uR2; uniform float uSnow;",
      color: `{ vec4 t = texture2D(uNoise, vWP.xz / 2.3 + vWP.y * 0.31); diffuseColor.rgb = mix(uR1, uR2, t.r) * (0.6 + 0.6 * t.g); }` });

    // Grass: one tuft of seven blades, copied thousands of times and shaded like the ground under it.
    const r = rng(4), p: number[] = [], tip: number[] = [];
    for (let i = 0; i < 9; i++) {
      const a = r() * 6.283, d = r() * 0.5, x = Math.cos(a) * d, z = Math.sin(a) * d, t = r() * 6.283, w = 0.015 + r() * 0.013, h = 0.24 + r() * 0.34, l = 0.10 + r() * 0.2;
      p.push(x - Math.cos(t) * w, 0, z - Math.sin(t) * w, x + Math.cos(t) * w, 0, z + Math.sin(t) * w, x + Math.sin(t) * l, h, z - Math.cos(t) * l); tip.push(0, 0, 1);
    }
    this.blades = new THREE.BufferGeometry();
    this.blades.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    this.blades.setAttribute("normal", new THREE.Float32BufferAttribute(p.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    this.blades.setAttribute("aTip", new THREE.Float32BufferAttribute(tip, 1));

  }
}
